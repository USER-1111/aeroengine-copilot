#!/usr/bin/env python3
"""阶段一验证 B：第二场景（二维低速翼型）NeuralFoil 代理模型可行性与经典风洞数据核对

验证内容：
  1. 跨几何泛化：NACA 0012（对称）、NACA 2412（中等弯度）、NACA 4412（大弯度）三个经典翼型；
  2. 物理一致性校验：
     - NACA 0012 在 α = 0° 时 CL ≈ 0（对称翼型零升力迎角为 0°）；
     - 线性段升力线斜率 dCL/dα 接近薄翼理论 2π/rad（~0.105–0.110 /deg）；
     - 弯度递增（0012 → 2412 → 4412）时零迎角升力系数 CL(0°) 严格递增；
  3. 公开经典数据核对：与 Abbott & von Doenhoff《Theory of Wing Sections》公布值比对；
  4. 推理延迟与置信度（analysis_confidence）输出，检查在普通学生电脑 CPU 上能否实时交互。

用法：
  uv run --with neuralfoil --with aerosandbox --with numpy python3 experiments/ai_sim_feasibility/bench_neuralfoil.py
"""

from __future__ import annotations

import json
import time
from pathlib import Path

import neuralfoil as nf
import numpy as np

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT_JSON = Path(__file__).resolve().parent / "results_neuralfoil.json"


def naca4_coords(code: str, n_pts: int = 100) -> np.ndarray:
    """生成标准 NACA 4 位数翼型 (x, y) 闭环坐标（尾缘→上表面→前缘→下表面→尾缘）。"""
    m = int(code[0]) / 100.0
    p = int(code[1]) / 10.0
    t = int(code[2:]) / 100.0

    beta = np.linspace(0, np.pi, n_pts)
    x = 0.5 * (1.0 - np.cos(beta))  # 余弦分布加密前/尾缘
    yt = 5 * t * (
        0.2969 * np.sqrt(x)
        - 0.1260 * x
        - 0.3516 * x**2
        + 0.2843 * x**3
        - 0.1036 * x**4  # 闭合尾缘系数
    )

    if m == 0 or p == 0:
        yc = np.zeros_like(x)
        dyc = np.zeros_like(x)
    else:
        yc = np.where(
            x < p,
            m / p**2 * (2 * p * x - x**2),
            m / (1 - p) ** 2 * ((1 - 2 * p) + 2 * p * x - x**2),
        )
        dyc = np.where(
            x < p,
            2 * m / p**2 * (p - x),
            2 * m / (1 - p) ** 2 * (p - x),
        )

    theta = np.arctan(dyc)
    xu = x - yt * np.sin(theta)
    yu = yc + yt * np.cos(theta)
    xl = x + yt * np.sin(theta)
    yl = yc - yt * np.cos(theta)

    xs = np.concatenate([xu[::-1], xl[1:]])
    ys = np.concatenate([yu[::-1], yl[1:]])
    return np.column_stack([xs, ys])


# Abbott & von Doenhoff《Theory of Wing Sections》(Re = 3e6, 光滑表面) 经典公开参考值
ABBOTT_REF = {
    "0012": {0.0: 0.00, 4.0: 0.43, 8.0: 0.86},
    "2412": {0.0: 0.24, 4.0: 0.66, 8.0: 1.07},
    "4412": {0.0: 0.45, 4.0: 0.87, 8.0: 1.28},
}


def main():
    alphas = np.array([-4.0, 0.0, 2.0, 4.0, 6.0, 8.0, 12.0, 16.0])
    re = 3.0e6
    model_size = "large"

    report = {"Re": re, "model_size": model_size, "airfoils": {}}
    print(f"=== NeuralFoil 二维翼型基线验证（Re = {re:.0e}, model = {model_size}）===\n")
    print(f"{'翼型':<10} {'CL(0°)':>8} {'CL(4°)':>8} {'CL(8°)':>8} {'dCL/dα(/deg)':>14} {'CD(4°)':>9} {'置信度(4°)':>10} {'单次耗时(ms)':>12}")
    print("-" * 88)

    cl0_list = []
    for code in ["0012", "2412", "4412"]:
        coords = naca4_coords(code)
        # Warmup
        out = nf.get_aero_from_coordinates(coords, alpha=alphas, Re=re, model_size=model_size)
        t0 = time.perf_counter()
        for _ in range(20):
            out = nf.get_aero_from_coordinates(coords, alpha=alphas, Re=re, model_size=model_size)
        batch_ms = (time.perf_counter() - t0) * 1000.0 / 20.0

        # Single-point latency
        t1 = time.perf_counter()
        for _ in range(20):
            nf.get_aero_from_coordinates(coords, alpha=4.0, Re=re, model_size=model_size)
        single_ms = (time.perf_counter() - t1) * 1000.0 / 20.0

        cl = np.asarray(out["CL"], dtype=float)
        cd = np.asarray(out["CD"], dtype=float)
        conf = np.asarray(out["analysis_confidence"], dtype=float)

        idx0 = int(np.where(alphas == 0.0)[0][0])
        idx4 = int(np.where(alphas == 4.0)[0][0])
        idx8 = int(np.where(alphas == 8.0)[0][0])
        slope = (cl[idx8] - cl[idx0]) / 8.0
        cl0_list.append(float(cl[idx0]))

        ref = ABBOTT_REF[code]
        ref_diffs = {
            f"alpha_{a:.0f}": {
                "neuralfoil_CL": float(cl[int(np.where(alphas == a)[0][0])]),
                "abbott_ref_CL": ref[a],
                "abs_diff": float(abs(cl[int(np.where(alphas == a)[0][0])] - ref[a])),
            }
            for a in [0.0, 4.0, 8.0]
        }

        print(
            f"NACA {code:<5} {cl[idx0]:>8.3f} {cl[idx4]:>8.3f} {cl[idx8]:>8.3f} "
            f"{slope:>14.4f} {cd[idx4]:>9.5f} {conf[idx4]:>10.3f} {single_ms:>12.2f}"
        )

        report["airfoils"][f"NACA_{code}"] = {
            "alphas_deg": alphas.tolist(),
            "CL": cl.tolist(),
            "CD": cd.tolist(),
            "confidence": conf.tolist(),
            "lift_slope_per_deg": float(slope),
            "single_point_latency_ms": float(single_ms),
            "batch_8_latency_ms": float(batch_ms),
            "abbott_comparison": ref_diffs,
        }

    # Physical sanity assertions
    assert abs(cl0_list[0]) < 0.02, f"Symmetric NACA 0012 CL(0°) should be ~0, got {cl0_list[0]}"
    assert cl0_list[0] < cl0_list[1] < cl0_list[2], f"Camber trend broken: {cl0_list}"
    print("\n[PASS] 对称翼型零升力校验 & 弯度递增升力单调性校验通过！")

    OUT_JSON.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"结果已写入 {OUT_JSON.relative_to(REPO_ROOT)}")


if __name__ == "__main__":
    main()
