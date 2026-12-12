#!/usr/bin/env python3
"""阶段一验证 C：6 维多工况 × 连续可变几何（N1, H, Ma, T4, fanD, bprScale）代理模型横向对比

直接调用仓库已验证的 0D 涡扇循环（demo/assets/sim.js）批量生成 6 维样本，
采用严格的「未见几何区间 + 未见高度工况」留出切分，横向对比：
  1. 二次多项式响应面（现有前端代理同族基线）
  2. 三次多项式响应面
  3. 梯度提升树（GBDT）
  4. 多层感知机（MLP 64×64）
  5. 高斯过程回归（GPR，Matérn 5/2）

评估指标：推力 F (kN) 与排气温度 EGT (°C) 的未见留出 MAE / RMSE / 最大相对误差、
EGT 红线（950 °C）判分翻转率、训练耗时与单次/批量推理延迟。

用法：
  uv run --with numpy --with scipy --with scikit-learn python3 experiments/ai_sim_feasibility/bench_multi_condition_surrogates.py
"""

from __future__ import annotations

import json
import subprocess
import time
from pathlib import Path

import numpy as np
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import ConstantKernel, Matern, WhiteKernel
from sklearn.linear_model import Ridge
from sklearn.neural_network import MLPRegressor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import PolynomialFeatures, StandardScaler

REPO_ROOT = Path(__file__).resolve().parents[2]
SIM_JS = REPO_ROOT / "demo" / "assets" / "sim.js"
OUT_JSON = Path(__file__).resolve().parent / "results_multi_condition.json"


def sample_sim_js(points: np.ndarray) -> np.ndarray:
    """单次 Node 进程批量调用 demo/assets/sim.js 的 0D 循环模型，返回 [F, egt, sfc]。"""
    payload = json.dumps(points.tolist())
    code = (
        "const sim = require(process.argv[1]);"
        "let buf = '';"
        "process.stdin.on('data', c => buf += c);"
        "process.stdin.on('end', () => {"
        "  const pts = JSON.parse(buf);"
        "  const out = pts.map(([n1, h, ma, t4, fanD, bprScale]) => {"
        "    const r = sim.runSimulation({ n1, h, ma, t4, fanD, bprScale, model: 'cycle', fault: false });"
        "    return [r.F, r.egt, r.sfc];"
        "  });"
        "  process.stdout.write(JSON.stringify(out));"
        "});"
    )
    res = subprocess.run(
        ["node", "-e", code, str(SIM_JS)],
        input=payload,
        text=True,
        capture_output=True,
        check=True,
    )
    return np.asarray(json.loads(res.stdout), dtype=float)


def build_dataset(seed: int = 2026):
    rng = np.random.default_rng(seed)
    n_total = 1200
    low = np.array([35.0, 0.0, 0.0, 1620.0, 0.85, 0.75])
    high = np.array([100.0, 11000.0, 0.85, 1950.0, 1.15, 1.25])
    X = rng.uniform(low, high, size=(n_total, 6))
    Y = sample_sim_js(X)

    # 严格留出：未见几何区间 fanD ∈ (0.96, 1.04) 或 未见高度带 H ∈ (7000, 9000)
    unseen_geom = (X[:, 4] > 0.96) & (X[:, 4] < 1.04)
    unseen_alt = (X[:, 1] > 7000.0) & (X[:, 1] < 9000.0)
    hold_mask = unseen_geom | unseen_alt
    train_mask = ~hold_mask

    return (
        X[train_mask],
        Y[train_mask],
        X[hold_mask],
        Y[hold_mask],
        unseen_geom[hold_mask],
        unseen_alt[hold_mask],
    )


def main():
    X_tr, Y_tr, X_te, Y_te, is_geom, is_alt = build_dataset()
    print(f"数据集切分：训练 {len(X_tr)} 点 | 严格留出 {len(X_te)} 点（未见几何 {is_geom.sum()} / 未见高度 {is_alt.sum()}）\n")

    specs = [
        (
            "poly_deg2",
            "二次多项式响应面",
            lambda: make_pipeline(StandardScaler(), PolynomialFeatures(2), Ridge(alpha=1e-6)),
        ),
        (
            "poly_deg3",
            "三次多项式响应面",
            lambda: make_pipeline(StandardScaler(), PolynomialFeatures(3), Ridge(alpha=1e-5)),
        ),
        (
            "gbdt",
            "梯度提升树 (HistGBDT)",
            lambda: HistGradientBoostingRegressor(max_iter=250, max_depth=6, learning_rate=0.07, random_state=42),
        ),
        (
            "mlp_64x64",
            "多层感知机 (MLP 64×64)",
            lambda: make_pipeline(
                StandardScaler(),
                MLPRegressor(
                    hidden_layer_sizes=(64, 64),
                    activation="tanh",
                    solver="lbfgs",
                    max_iter=1000,
                    alpha=1e-4,
                    random_state=42,
                ),
            ),
        ),
        (
            "gpr_matern",
            "高斯过程 (GPR Matérn)",
            lambda: make_pipeline(
                StandardScaler(),
                GaussianProcessRegressor(
                    kernel=ConstantKernel(1.0) * Matern(length_scale=np.ones(6), nu=2.5) + WhiteKernel(1e-6),
                    normalize_y=True,
                    n_restarts_optimizer=1,
                    random_state=42,
                ),
            ),
        ),
    ]

    report = {
        "n_train": int(len(X_tr)),
        "n_holdout": int(len(X_te)),
        "n_unseen_geom": int(is_geom.sum()),
        "n_unseen_alt": int(is_alt.sum()),
        "models": {},
    }

    print(
        f"{'模型':<24} {'F_RMSE(kN)':>10} {'F_MaxErr%':>10} {'EGT_RMSE(°C)':>13} "
        f"{'红线翻转率%':>10} {'训练(s)':>8} {'100点推理(ms)':>13}"
    )
    print("-" * 96)

    redline_true = Y_te[:, 1] > 950.0
    batch_100 = X_te[:100]

    for key, label, factory in specs:
        t0 = time.perf_counter()
        # GPR 限制 350 个训练子样本以保持合理训练时间（反映 GPR O(N^3) 扩展性边界）
        if key == "gpr_matern" and len(X_tr) > 350:
            idx_sub = np.linspace(0, len(X_tr) - 1, 350, dtype=int)
            Xf, Yf = X_tr[idx_sub], Y_tr[idx_sub]
        else:
            Xf, Yf = X_tr, Y_tr

        m_f = factory().fit(Xf, Yf[:, 0])
        m_egt = factory().fit(Xf, Yf[:, 1])
        train_s = time.perf_counter() - t0

        pred_f = m_f.predict(X_te)
        pred_egt = m_egt.predict(X_te)

        f_rmse = float(np.sqrt(np.mean((pred_f - Y_te[:, 0]) ** 2)))
        f_max_rel = float(np.max(np.abs(pred_f - Y_te[:, 0]) / np.maximum(np.abs(Y_te[:, 0]), 1.0) * 100.0))
        egt_rmse = float(np.sqrt(np.mean((pred_egt - Y_te[:, 1]) ** 2)))
        flip_rate = float(np.mean((pred_egt > 950.0) != redline_true) * 100.0)

        t1 = time.perf_counter()
        for _ in range(30):
            m_f.predict(batch_100)
            m_egt.predict(batch_100)
        infer_100_ms = (time.perf_counter() - t1) * 1000.0 / 30.0

        print(
            f"{label:<22} {f_rmse:>10.3f} {f_max_rel:>9.2f}% {egt_rmse:>13.2f} "
            f"{flip_rate:>9.2f}% {train_s:>8.2f} {infer_100_ms:>13.2f}"
        )

        report["models"][key] = {
            "label": label,
            "train_samples": int(len(Xf)),
            "train_seconds": float(train_s),
            "thrust_rmse_kN": f_rmse,
            "thrust_max_rel_err_pct": f_max_rel,
            "egt_rmse_C": egt_rmse,
            "egt_redline_flip_rate_pct": flip_rate,
            "infer_100_pts_ms": float(infer_100_ms),
        }

    OUT_JSON.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n结果已写入 {OUT_JSON.relative_to(REPO_ROOT)}")


if __name__ == "__main__":
    main()
