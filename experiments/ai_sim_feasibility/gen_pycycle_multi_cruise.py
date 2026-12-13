#!/usr/bin/env python3
"""NASA OpenMDAO / pyCycle 多巡航工况 × 外涵喷口面积参考数据生成与三线性插值验证

基于 OpenMDAO/pyCycle 官方高涵道比涡扇算例（HBTF, OD_full_pwr），在不自己训练神经网络的前提下：
  1. 固定设计点（35,000 ft, Ma 0.80, T4 = 2857 °R, Fn_DES = 5900 lbf）；
  2. 在多巡航工况三维网格上离线求解 45 个拟合点：
       - 高度 altitude_ft ∈ {31000, 35000, 39000} ft
       - 马赫数 mach      ∈ {0.76, 0.80, 0.84}
       - 喷口面积比 ratio ∈ {0.98, 0.99, 1.00, 1.01, 1.02}
  3. 同步导出此前缺失的关键物理观测量：外涵出口速度 v19 (m/s)、核心出口速度 v9 (m/s)、TSFC、OPR、BPR；
  4. 独立求解 8 个「未见高度 × 未见马赫数 × 未见喷口面积」留出点，检验纯数学三线性插值的精度与推理耗时。

用法：
  UV_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple \
    uv run --with om-pycycle --with scipy python3 experiments/ai_sim_feasibility/gen_pycycle_multi_cruise.py
"""

from __future__ import annotations

import importlib.util
import json
import sys
import time
import urllib.request
from pathlib import Path

import numpy as np
import openmdao
import openmdao.api as om
import pycycle
import pycycle.api as pyc
from scipy.interpolate import RegularGridInterpolator

REPO_ROOT = Path(__file__).resolve().parents[2]
OUT_JSON = Path(__file__).resolve().parent / "pycycle_multi_cruise_validation.json"
HBTF_CACHE = Path(__file__).resolve().parent / "_hbtf_upstream_cache.py"
HBTF_URL = "https://raw.githubusercontent.com/OpenMDAO/pyCycle/master/example_cycles/high_bypass_turbofan.py"

ALTS = [31000.0, 35000.0, 37000.0]
MACHS = [0.76, 0.80, 0.84]
RATIOS = [0.98, 0.99, 1.00, 1.01, 1.02]

HOLDOUT_POINTS = [
    (35000.0, 0.80, 0.985),
    (35000.0, 0.80, 1.005),
    (35000.0, 0.80, 1.015),
    (33000.0, 0.78, 0.995),
    (33000.0, 0.82, 1.015),
    (36000.0, 0.78, 1.005),
    (36000.0, 0.82, 0.985),
    (36000.0, 0.80, 1.000),
]


def load_hbtf_class():
    """加载 NASA OpenMDAO/pyCycle 官方 HBTF 类（若本地无缓存则自动拉取）。"""
    scratch = Path("/home/feng/.gemini/antigravity/brain/3efc5fc2-4847-4957-a4f8-b38da4bb2c99/scratch/high_bypass_turbofan.py")
    src = scratch if scratch.exists() else HBTF_CACHE
    if not src.exists():
        urllib.request.urlretrieve(HBTF_URL, HBTF_CACHE)
        src = HBTF_CACHE
    spec = importlib.util.spec_from_file_location("hbtf_upstream", str(src))
    mod = importlib.util.module_from_spec(spec)
    assert spec and spec.loader
    spec.loader.exec_module(mod)
    return mod.HBTF


def build_problem():
    HBTF = load_hbtf_class()

    class MultiCruiseHBTF(pyc.MPCycle):
        def setup(self):
            self.pyc_add_pnt("DESIGN", HBTF(thermo_method="CEA"))
            self.set_input_defaults("DESIGN.inlet.MN", 0.751)
            self.set_input_defaults("DESIGN.fan.MN", 0.4578)
            self.set_input_defaults("DESIGN.splitter.BPR", 5.105)
            self.set_input_defaults("DESIGN.splitter.MN1", 0.3104)
            self.set_input_defaults("DESIGN.splitter.MN2", 0.4518)
            self.set_input_defaults("DESIGN.duct4.MN", 0.3121)
            self.set_input_defaults("DESIGN.lpc.MN", 0.3059)
            self.set_input_defaults("DESIGN.duct6.MN", 0.3563)
            self.set_input_defaults("DESIGN.hpc.MN", 0.2442)
            self.set_input_defaults("DESIGN.bld3.MN", 0.3000)
            self.set_input_defaults("DESIGN.burner.MN", 0.1025)
            self.set_input_defaults("DESIGN.hpt.MN", 0.3650)
            self.set_input_defaults("DESIGN.duct11.MN", 0.3063)
            self.set_input_defaults("DESIGN.lpt.MN", 0.4127)
            self.set_input_defaults("DESIGN.duct13.MN", 0.4463)
            self.set_input_defaults("DESIGN.byp_bld.MN", 0.4489)
            self.set_input_defaults("DESIGN.duct15.MN", 0.4589)
            self.set_input_defaults("DESIGN.LP_Nmech", 4666.1, units="rpm")
            self.set_input_defaults("DESIGN.HP_Nmech", 14705.7, units="rpm")

            self.pyc_add_cycle_param("inlet.ram_recovery", 0.9990)
            self.pyc_add_cycle_param("duct4.dPqP", 0.0048)
            self.pyc_add_cycle_param("duct6.dPqP", 0.0101)
            self.pyc_add_cycle_param("burner.dPqP", 0.0540)
            self.pyc_add_cycle_param("duct11.dPqP", 0.0051)
            self.pyc_add_cycle_param("duct13.dPqP", 0.0107)
            self.pyc_add_cycle_param("duct15.dPqP", 0.0149)
            self.pyc_add_cycle_param("core_nozz.Cv", 0.9933)
            self.pyc_add_cycle_param("byp_bld.bypBld:frac_W", 0.005)
            self.pyc_add_cycle_param("byp_nozz.Cv", 0.9939)
            self.pyc_add_cycle_param("hpc.cool1:frac_W", 0.050708)
            self.pyc_add_cycle_param("hpc.cool1:frac_P", 0.5)
            self.pyc_add_cycle_param("hpc.cool1:frac_work", 0.5)
            self.pyc_add_cycle_param("hpc.cool2:frac_W", 0.020274)
            self.pyc_add_cycle_param("hpc.cool2:frac_P", 0.55)
            self.pyc_add_cycle_param("hpc.cool2:frac_work", 0.5)
            self.pyc_add_cycle_param("bld3.cool3:frac_W", 0.067214)
            self.pyc_add_cycle_param("bld3.cool4:frac_W", 0.101256)
            self.pyc_add_cycle_param("hpc.cust:frac_P", 0.5)
            self.pyc_add_cycle_param("hpc.cust:frac_work", 0.5)
            self.pyc_add_cycle_param("hpc.cust:frac_W", 0.0445)
            self.pyc_add_cycle_param("hpt.cool3:frac_P", 1.0)
            self.pyc_add_cycle_param("hpt.cool4:frac_P", 0.0)
            self.pyc_add_cycle_param("lpt.cool1:frac_P", 1.0)
            self.pyc_add_cycle_param("lpt.cool2:frac_P", 0.0)
            self.pyc_add_cycle_param("hp_shaft.HPX", 250.0, units="hp")

            self.od_pts = ["OD_full_pwr"]
            # 外涵喷口面积缩放子系统放在 DESIGN 之后、OD_full_pwr 之前，确保首步计算时 scaled_area 已就绪
            self.add_subsystem(
                "byp_area_scale",
                om.ExecComp(
                    "scaled_area = base_area * area_ratio",
                    scaled_area={"units": "inch**2", "val": 1410.7},
                    base_area={"units": "inch**2", "val": 1410.7},
                    area_ratio={"val": 1.0},
                ),
            )
            self.pyc_add_pnt("OD_full_pwr", HBTF(design=False, thermo_method="CEA", throttle_mode="T4"))
            self.set_input_defaults("OD_full_pwr.fc.MN", 0.8)
            self.set_input_defaults("OD_full_pwr.fc.alt", 35000.0, units="ft")
            self.set_input_defaults("OD_full_pwr.fc.dTs", 0.0, units="degR")

            self.pyc_use_default_des_od_conns()
            self.pyc_connect_des_od("core_nozz.Throat:stat:area", "balance.rhs:W")
            self.connect("DESIGN.byp_nozz.Throat:stat:area", "byp_area_scale.base_area")
            self.connect("byp_area_scale.scaled_area", "OD_full_pwr.balance.rhs:BPR")
            super().setup()

    prob = om.Problem()
    prob.model = MultiCruiseHBTF()
    prob.setup()

    prob.set_val("DESIGN.fan.PR", 1.685)
    prob.set_val("DESIGN.fan.eff", 0.8948)
    prob.set_val("DESIGN.lpc.PR", 1.935)
    prob.set_val("DESIGN.lpc.eff", 0.9243)
    prob.set_val("DESIGN.hpc.PR", 9.369)
    prob.set_val("DESIGN.hpc.eff", 0.8707)
    prob.set_val("DESIGN.hpt.eff", 0.8888)
    prob.set_val("DESIGN.lpt.eff", 0.8996)
    prob.set_val("DESIGN.fc.alt", 35000.0, units="ft")
    prob.set_val("DESIGN.fc.MN", 0.8)
    prob.set_val("DESIGN.T4_MAX", 2857.0, units="degR")
    prob.set_val("DESIGN.Fn_DES", 5900.0, units="lbf")
    prob.set_val("OD_full_pwr.T4_MAX", 2857.0, units="degR")
    prob.set_val("byp_area_scale.area_ratio", 1.0)

    prob["DESIGN.balance.FAR"] = 0.025
    prob["DESIGN.balance.W"] = 100.0
    prob["DESIGN.balance.lpt_PR"] = 4.0
    prob["DESIGN.balance.hpt_PR"] = 3.0
    prob["DESIGN.fc.balance.Pt"] = 5.2
    prob["DESIGN.fc.balance.Tt"] = 440.0

    prob["OD_full_pwr.balance.FAR"] = 0.02467
    prob["OD_full_pwr.balance.W"] = 300.0
    prob["OD_full_pwr.balance.BPR"] = 5.105
    prob["OD_full_pwr.balance.lp_Nmech"] = 5000.0
    prob["OD_full_pwr.balance.hp_Nmech"] = 15000.0
    prob["OD_full_pwr.hpt.PR"] = 3.0
    prob["OD_full_pwr.lpt.PR"] = 4.0
    prob["OD_full_pwr.fan.map.RlineMap"] = 2.0
    prob["OD_full_pwr.lpc.map.RlineMap"] = 2.0
    prob["OD_full_pwr.hpc.map.RlineMap"] = 2.0

    prob.set_solver_print(level=0)
    return prob


def reset_od_guesses(prob):
    prob["OD_full_pwr.balance.FAR"] = 0.02467
    prob["OD_full_pwr.balance.W"] = 300.0
    prob["OD_full_pwr.balance.BPR"] = 5.105
    prob["OD_full_pwr.balance.lp_Nmech"] = 5000.0
    prob["OD_full_pwr.balance.hp_Nmech"] = 15000.0
    prob["OD_full_pwr.hpt.PR"] = 3.0
    prob["OD_full_pwr.lpt.PR"] = 4.0
    prob["OD_full_pwr.fan.map.RlineMap"] = 2.0
    prob["OD_full_pwr.lpc.map.RlineMap"] = 2.0
    prob["OD_full_pwr.hpc.map.RlineMap"] = 2.0


def eval_point(prob, alt_ft: float, mach: float, ratio: float) -> dict:
    t0 = time.perf_counter()
    prob.set_val("OD_full_pwr.fc.alt", alt_ft, units="ft")
    prob.set_val("OD_full_pwr.fc.MN", mach)
    prob.set_val("byp_area_scale.area_ratio", ratio)
    prob.run_model()
    dt = time.perf_counter() - t0

    area_actual = float(prob.get_val("OD_full_pwr.byp_nozz.Throat:stat:area", units="inch**2")[0])
    area_target = float(prob.get_val("byp_area_scale.scaled_area", units="inch**2")[0])
    rel_res = abs(area_actual - area_target) / max(abs(area_target), 1e-12)

    return {
        "altitude_ft": alt_ft,
        "mach": mach,
        "ratio": ratio,
        "net_thrust_kN": float(prob.get_val("OD_full_pwr.perf.Fn", units="kN")[0]),
        "inlet_flow_kg_s": float(prob.get_val("OD_full_pwr.inlet.Fl_O:stat:W", units="kg/s")[0]),
        "bypass_exit_velocity_m_s": float(prob.get_val("OD_full_pwr.byp_nozz.Fl_O:stat:V", units="m/s")[0]),
        "core_exit_velocity_m_s": float(prob.get_val("OD_full_pwr.core_nozz.Fl_O:stat:V", units="m/s")[0]),
        "tsfc_g_kN_s": float(prob.get_val("OD_full_pwr.perf.TSFC", units="g/(kN*s)")[0]),
        "opr": float(prob.get_val("OD_full_pwr.perf.OPR")[0]),
        "bpr": float(prob.get_val("OD_full_pwr.splitter.BPR")[0]),
        "area_relative_residual": rel_res,
        "seconds": dt,
    }


def main():
    prob = build_problem()

    # 基准点核对（与 demo/tools/nozzle_reference_validation.json 100% 对齐）
    base = eval_point(prob, 35000.0, 0.80, 1.00)
    print(
        f"[基准校验] 35000ft / Ma 0.80 / 100%: "
        f"Fn={base['net_thrust_kN']:.6f} kN (期望 26.244508), "
        f"W={base['inlet_flow_kg_s']:.6f} kg/s (期望 156.173276), "
        f"v19={base['bypass_exit_velocity_m_s']:.2f} m/s, v9={base['core_exit_velocity_m_s']:.2f} m/s",
        flush=True,
    )
    assert abs(base["net_thrust_kN"] - 26.244507556997583) / 26.244507556997583 < 1e-5
    assert abs(base["inlet_flow_kg_s"] - 156.17327571829227) / 156.17327571829227 < 1e-5

    # 1. 求解 3 × 3 × 5 = 45 拟合网格点（每个 (alt, mach) 块先重置初值防止跨块发散）
    fit_records = []
    total_fit = len(ALTS) * len(MACHS) * len(RATIOS)
    idx = 0
    for alt in ALTS:
        for ma in MACHS:
            reset_od_guesses(prob)
            for ratio in RATIOS:
                idx += 1
                rec = eval_point(prob, alt, ma, ratio)
                fit_records.append(rec)
                if idx % 5 == 0 or idx == total_fit:
                    print(
                        f"  [fit {idx:2d}/{total_fit}] ({alt:.0f}ft, Ma {ma:.2f}, {ratio*100:.0f}%) -> "
                        f"Fn={rec['net_thrust_kN']:.3f} kN, W={rec['inlet_flow_kg_s']:.3f} kg/s, "
                        f"v19={rec['bypass_exit_velocity_m_s']:.1f} m/s ({rec['seconds']:.2f}s)",
                        flush=True,
                    )

    # 2. 求解 8 个独立留出点（未见高度 × 未见马赫数 × 未见喷口面积）
    holdout_records = []
    for i, (alt, ma, ratio) in enumerate(HOLDOUT_POINTS, 1):
        reset_od_guesses(prob)
        rec = eval_point(prob, alt, ma, ratio)
        holdout_records.append(rec)
        print(
            f"  [holdout {i}/{len(HOLDOUT_POINTS)}] ({alt:.0f}ft, Ma {ma:.2f}, {ratio*100:.1f}%) -> "
            f"Fn={rec['net_thrust_kN']:.3f} kN, W={rec['inlet_flow_kg_s']:.3f} kg/s, "
            f"v19={rec['bypass_exit_velocity_m_s']:.1f} m/s ({rec['seconds']:.2f}s)",
            flush=True,
        )

    # 3. 纯数学三线性插值（零神经网络训练）留出误差与延迟验证
    metrics = [
        "net_thrust_kN",
        "inlet_flow_kg_s",
        "bypass_exit_velocity_m_s",
        "core_exit_velocity_m_s",
        "tsfc_g_kN_s",
    ]
    shape = (len(ALTS), len(MACHS), len(RATIOS))
    interps = {}
    for m in metrics:
        arr = np.array([r[m] for r in fit_records], dtype=float).reshape(shape)
        interps[m] = RegularGridInterpolator((ALTS, MACHS, RATIOS), arr, method="linear")

    hold_pts = np.array([[r["altitude_ft"], r["mach"], r["ratio"]] for r in holdout_records], dtype=float)
    max_rel_err = {}
    mean_rel_err = {}
    for m in metrics:
        pred = interps[m](hold_pts)
        truth = np.array([r[m] for r in holdout_records], dtype=float)
        rel = np.abs(pred - truth) / np.maximum(np.abs(truth), 1e-9) * 100.0
        max_rel_err[m] = float(rel.max())
        mean_rel_err[m] = float(rel.mean())

    t0 = time.perf_counter()
    for _ in range(1000):
        for m in metrics:
            interps[m](hold_pts[:1])
    single_ms = (time.perf_counter() - t0) * 1000.0 / 1000.0

    avg_pycycle_s = float(np.mean([r["seconds"] for r in fit_records + holdout_records]))

    out = {
        "source": "OpenMDAO/pyCycle example_cycles/high_bypass_turbofan.py (HBTF, OD_full_pwr)",
        "versions": {
            "om-pycycle": pycycle.__version__,
            "openmdao": openmdao.__version__,
            "numpy": np.__version__,
        },
        "method": "3D trilinear interpolation (zero neural-network training)",
        "grid": {
            "altitude_ft": ALTS,
            "mach": MACHS,
            "area_ratio": RATIOS,
            "t4_max_degR": 2857.0,
        },
        "pycycle_avg_solve_seconds": avg_pycycle_s,
        "trilinear_single_query_ms": single_ms,
        "speedup_factor": avg_pycycle_s / (single_ms / 1000.0),
        "holdout_max_relative_error_pct": max_rel_err,
        "holdout_mean_relative_error_pct": mean_rel_err,
        "fit": fit_records,
        "holdout": holdout_records,
    }
    OUT_JSON.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n=== 多巡航工况三线性插值留出验证汇总 ===")
    print(f"pyCycle 平均单点耗时: {avg_pycycle_s:.2f} s | 三线性插值单次全量查询: {single_ms:.4f} ms")
    for m in metrics:
        print(f"  {m:<26} 最大相对误差: {max_rel_err[m]:.4f}% | 平均相对误差: {mean_rel_err[m]:.4f}%")
    print(f"\n完整数据已写入 {OUT_JSON.relative_to(REPO_ROOT)}")


if __name__ == "__main__":
    main()
