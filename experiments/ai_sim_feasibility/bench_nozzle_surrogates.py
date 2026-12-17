#!/usr/bin/env python3
"""阶段一验证 A：外涵喷口参考数据（pyCycle）代理模型对比与 41 档门槛搜索验证

基于仓库已验证的 pyCycle 参考数据（demo/tools/nozzle_reference_validation.json）：
  - 5 个拟合点（98%, 99%, 100%, 101%, 102%）
  - 4 个独立留出点（98.5%, 99.5%, 100.5%, 101.5%）
横向对比 5 类轻量代理模型：
  1. 分段线性插值（当前前端基线）
  2. 二次 / 三次多项式响应面
  3. 高斯过程回归（GPR）
  4. 多层感知机（MLP）
  5. 梯度提升树（GBDT）
并验证 1% 步长（5 档）与 0.1% 步长（41 档）在 26.2 / 26.3 / 27.0 kN 三个门槛下的选型一致性与延迟。

用法：
  uv run --with numpy --with scipy --with scikit-learn python3 experiments/ai_sim_feasibility/bench_nozzle_surrogates.py
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import numpy as np
from sklearn.ensemble import GradientBoostingRegressor
from sklearn.gaussian_process import GaussianProcessRegressor
from sklearn.gaussian_process.kernels import ConstantKernel, Matern, WhiteKernel
from sklearn.neural_network import MLPRegressor
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler

REPO_ROOT = Path(__file__).resolve().parents[2]
VAL_JSON = REPO_ROOT / "demo" / "tools" / "nozzle_reference_validation.json"
OUT_JSON = Path(__file__).resolve().parent / "results_nozzle_surrogates.json"


def load_data():
    raw = json.loads(VAL_JSON.read_text(encoding="utf-8"))
    fit = raw["fit"]
    hold = raw["holdout"]
    x_fit = np.array([d["ratio"] * 100.0 for d in fit], dtype=float)
    y_fit = np.array([[d["net_thrust_kN"], d["inlet_flow_kg_s"]] for d in fit], dtype=float)
    x_hold = np.array([d["ratio"] * 100.0 for d in hold], dtype=float)
    y_hold = np.array([[d["net_thrust_kN"], d["inlet_flow_kg_s"]] for d in hold], dtype=float)
    pycycle_avg_s = float(np.mean([d["seconds"] for d in fit + hold]))
    return x_fit, y_fit, x_hold, y_hold, pycycle_avg_s


def make_models(x_fit: np.ndarray, y_fit: np.ndarray):
    X = x_fit.reshape(-1, 1)
    models = {}

    # 1. Piecewise linear interpolation (current frontend baseline)
    def pred_linear(xq: np.ndarray) -> np.ndarray:
        f = np.interp(xq, x_fit, y_fit[:, 0])
        m = np.interp(xq, x_fit, y_fit[:, 1])
        return np.column_stack([f, m])

    models["piecewise_linear"] = ("分段线性插值（当前基线）", pred_linear)

    # 2. Cubic polynomial response surface
    c_f = np.polyfit(x_fit, y_fit[:, 0], deg=3)
    c_m = np.polyfit(x_fit, y_fit[:, 1], deg=3)

    def pred_poly3(xq: np.ndarray) -> np.ndarray:
        return np.column_stack([np.polyval(c_f, xq), np.polyval(c_m, xq)])

    models["poly_deg3"] = ("三次多项式响应面", pred_poly3)

    # 3. Gaussian Process Regression (Matérn 5/2)
    gprs = []
    for col in range(2):
        kernel = ConstantKernel(1.0) * Matern(length_scale=1.5, nu=2.5) + WhiteKernel(noise_level=1e-8)
        g = make_pipeline(
            StandardScaler(),
            GaussianProcessRegressor(kernel=kernel, normalize_y=True, n_restarts_optimizer=5, random_state=42),
        )
        g.fit(X, y_fit[:, col])
        gprs.append(g)

    def pred_gpr(xq: np.ndarray) -> np.ndarray:
        Xq = xq.reshape(-1, 1)
        return np.column_stack([gprs[0].predict(Xq), gprs[1].predict(Xq)])

    models["gpr_matern"] = ("高斯过程回归 (GPR)", pred_gpr)

    # 4. Small MLP
    mlps = []
    for col in range(2):
        m = make_pipeline(
            StandardScaler(),
            MLPRegressor(
                hidden_layer_sizes=(32, 32),
                activation="tanh",
                solver="lbfgs",
                max_iter=2000,
                alpha=1e-4,
                random_state=42,
            ),
        )
        m.fit(X, y_fit[:, col])
        mlps.append(m)

    def pred_mlp(xq: np.ndarray) -> np.ndarray:
        Xq = xq.reshape(-1, 1)
        return np.column_stack([mlps[0].predict(Xq), mlps[1].predict(Xq)])

    models["mlp_32x32"] = ("多层感知机 (MLP 32×32)", pred_mlp)

    # 5. Gradient Boosted Trees
    gbdts = []
    for col in range(2):
        gb = GradientBoostingRegressor(n_estimators=100, max_depth=2, learning_rate=0.08, random_state=42)
        gb.fit(X, y_fit[:, col])
        gbdts.append(gb)

    def pred_gbdt(xq: np.ndarray) -> np.ndarray:
        Xq = xq.reshape(-1, 1)
        return np.column_stack([gbdts[0].predict(Xq), gbdts[1].predict(Xq)])

    models["gbdt"] = ("梯度提升树 (GBDT)", pred_gbdt)

    return models


def solve_threshold(pred_fn, candidates: np.ndarray, min_thrust_kn: float):
    y = pred_fn(candidates)
    feasible = [(float(a), float(y[i, 0]), float(y[i, 1])) for i, a in enumerate(candidates) if y[i, 0] >= min_thrust_kn]
    if not feasible:
        return None
    return max(feasible, key=lambda item: item[2])


def main():
    x_fit, y_fit, x_hold, y_hold, pycycle_avg_s = load_data()
    models = make_models(x_fit, y_fit)

    grid_5 = np.array([98.0, 99.0, 100.0, 101.0, 102.0])
    grid_41 = np.round(np.linspace(98.0, 102.0, 41), 1)
    thresholds = [26.2, 26.3, 27.0]

    report = {
        "pycycle_avg_solve_seconds": pycycle_avg_s,
        "models": {},
    }

    print(f"=== 外涵喷口参考模型对比（pyCycle 平均单点耗时 {pycycle_avg_s:.2f} s）===\n")
    print(f"{'模型':<26} {'推力最大误差%':>12} {'流量最大误差%':>12} {'41点耗时(ms)':>12} {'26.2kN(5档)':>12} {'26.2kN(41档)':>13}")
    print("-" * 92)

    for key, (label, fn) in models.items():
        yh_pred = fn(x_hold)
        rel_f = np.abs(yh_pred[:, 0] - y_hold[:, 0]) / np.abs(y_hold[:, 0]) * 100.0
        rel_m = np.abs(yh_pred[:, 1] - y_hold[:, 1]) / np.abs(y_hold[:, 1]) * 100.0

        # Benchmark 41-point batch latency (averaged over 200 runs)
        t0 = time.perf_counter()
        for _ in range(200):
            fn(grid_41)
        batch_ms = (time.perf_counter() - t0) * 1000.0 / 200.0

        decisions_5 = {str(th): solve_threshold(fn, grid_5, th) for th in thresholds}
        decisions_41 = {str(th): solve_threshold(fn, grid_41, th) for th in thresholds}

        d5_262 = f"{decisions_5['26.2'][0]:.0f}%" if decisions_5["26.2"] else "无解"
        d41_262 = f"{decisions_41['26.2'][0]:.1f}%" if decisions_41["26.2"] else "无解"

        print(f"{label:<24} {rel_f.max():>11.4f}% {rel_m.max():>11.4f}% {batch_ms:>12.3f} {d5_262:>12} {d41_262:>13}")

        report["models"][key] = {
            "label": label,
            "holdout_max_rel_err_pct": {
                "net_thrust_kN": float(rel_f.max()),
                "inlet_flow_kg_s": float(rel_m.max()),
            },
            "holdout_mean_rel_err_pct": {
                "net_thrust_kN": float(rel_f.mean()),
                "inlet_flow_kg_s": float(rel_m.mean()),
            },
            "batch_41_latency_ms": float(batch_ms),
            "speedup_vs_pycycle_41pts": float((pycycle_avg_s * 41.0) / (batch_ms / 1000.0)),
            "decisions_5_step": decisions_5,
            "decisions_41_step": decisions_41,
        }

    OUT_JSON.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"\n结果已写入 {OUT_JSON.relative_to(REPO_ROOT)}")


if __name__ == "__main__":
    main()
