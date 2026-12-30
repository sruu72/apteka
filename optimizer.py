"""Pharmacy schedule optimizer powered by Google OR-Tools (CP-SAT)."""

from __future__ import annotations

from typing import Any


def _parse_time_minutes(hhmm: str) -> int | None:
    if not hhmm or ":" not in hhmm:
        return None
    parts = hhmm.split(":", 1)
    try:
        return int(parts[0]) * 60 + int(parts[1])
    except ValueError:
        return None


def _calc_shift_hours(shift: dict[str, Any]) -> float:
    start = _parse_time_minutes(shift.get("start", ""))
    end = _parse_time_minutes(shift.get("end", ""))
    if start is not None and end is not None:
        diff = end - start
        if diff <= 0:
            diff += 24 * 60
        return diff / 60.0
    return float(shift.get("hours", 0) or 0)


def _calc_rest_hours(prev_shift: dict[str, Any], next_shift: dict[str, Any]) -> float:
    prev_end = _parse_time_minutes(prev_shift.get("end", ""))
    next_start = _parse_time_minutes(next_shift.get("start", ""))
    if prev_end is None or next_start is None:
        return 24.0
    prev_start = _parse_time_minutes(prev_shift.get("start", ""))
    # Night shift ends on the next morning
    if prev_start is not None and prev_end <= prev_start:
        rest = next_start - prev_end
    else:
        rest = (24 * 60 - prev_end) + next_start
    return rest / 60.0


def _is_pharmacist(role: str) -> bool:
    return role in ("kier", "mgr")


def optimize_schedule(payload: dict[str, Any]) -> dict[str, Any]:
    """Optimize a monthly schedule using Google OR-Tools CP-SAT.

    Expected payload keys:
      - employees: list of {id, name, role, fte, pref}
      - shifts: dict of shiftCode -> shift metadata
      - settings: dict of {minStaffWeekday, minPharmacists, maxConsecutiveDays, checkRest, ...}
      - days: list of {day, dow, isOpen}
      - existingSchedule: dict of empId -> {dayStr: shiftCode} (preserves U and L)
      - baseNorm: float/int (monthly base hours for 1.0 FTE)
    """
    try:
        from ortools.sat.python import cp_model
    except ImportError as exc:
        raise RuntimeError(
            "Brak zainstalowanego pakietu 'ortools'. Zainstaluj go poleceniem: pip install ortools"
        ) from exc

    employees: list[dict[str, Any]] = payload.get("employees") or []
    shifts: dict[str, dict[str, Any]] = payload.get("shifts") or {}
    settings: dict[str, Any] = payload.get("settings") or {}
    days: list[dict[str, Any]] = payload.get("days") or []
    existing_schedule: dict[str, dict[str, str]] = payload.get("existingSchedule") or {}
    day_prefs: dict[str, dict[str, dict[str, str]]] = payload.get("dayPrefs") or {}
    base_norm: float = float(payload.get("baseNorm") or 0)
    minimize_changes: bool = bool(payload.get("minimizeChanges", False))
    freeze_before_day: int = int(payload.get("freezeBeforeDay", 0) or 0)

    if not employees or not days:
        return {"schedule": {}, "status": "EMPTY", "solver": "ortools"}

    min_staff = max(1, int(settings.get("minStaffWeekday", 2) or 2))
    max_staff_weekday = max(min_staff, int(settings.get("maxStaffWeekday", max(min_staff, len(employees))) or len(employees)))
    min_staff_per_shift = max(0, int(settings.get("minStaffPerShift", 1) if settings.get("minStaffPerShift") is not None else 1))
    max_staff_per_shift = max(max(1, min_staff_per_shift), int(settings.get("maxStaffPerShift", len(employees)) or len(employees)))
    min_pharm = max(0, int(settings.get("minPharmacists", 1) or 0))
    max_consec = max(3, int(settings.get("maxConsecutiveDays", 6) or 6))
    check_rest = bool(settings.get("checkRest", True))

    model = cp_model.CpModel()

    # Work shifts per day type
    configured_wd = settings.get("weekdayShifts")
    if isinstance(configured_wd, list) and configured_wd:
        weekday_shifts = [code for code in configured_wd if code in shifts]
    else:
        weekday_shifts = [code for code in ("R", "P") if code in shifts]
    if not weekday_shifts:
        weekday_shifts = [code for code in ("R", "P") if code in shifts]
    weekend_shifts = [code for code in ("S",) if code in shifts]
    all_work_codes = list(dict.fromkeys(weekday_shifts + weekend_shifts))

    # Scale hours by 10 to keep CP-SAT variables strictly integral
    shift_hours_scaled = {
        code: int(round(_calc_shift_hours(shifts[code]) * 10)) for code in all_work_codes
    }
    leave_hours_scaled = {
        code: int(round(_calc_shift_hours(shifts[code]) * 10))
        for code in ("U", "L")
        if code in shifts
    }

    # Precompute forbidden consecutive shift pairs (rest < 11h)
    forbidden_pairs: list[tuple[str, str]] = []
    if check_rest:
        for s1 in all_work_codes:
            for s2 in all_work_codes:
                if _calc_rest_hours(shifts[s1], shifts[s2]) < 11.0:
                    forbidden_pairs.append((s1, s2))

    # Decision variables: x[(e_idx, day_num, shift_code)] in {0, 1}
    x: dict[tuple[int, int, str], cp_model.IntVar] = {}
    day_info_by_num = {int(d["day"]): d for d in days}
    day_nums = sorted(day_info_by_num.keys())

    preserved: dict[str, dict[str, str]] = {}
    fixed_leave_hours: list[int] = []

    for e_idx, emp in enumerate(employees):
        emp_id = emp["id"]
        emp_sched = existing_schedule.get(emp_id) or {}
        preserved[emp_id] = {}
        leave_sum = 0
        for d in day_nums:
            d_str = str(d)
            cur = emp_sched.get(d_str)
            if cur in ("U", "L"):
                preserved[emp_id][d_str] = cur
                leave_sum += leave_hours_scaled.get(cur, 80)
                continue

            info = day_info_by_num[d]
            if not info.get("isOpen"):
                continue

            dow = int(info.get("dow", 1))
            allowed = weekend_shifts if dow in (0, 6) else weekday_shifts
            for s in allowed:
                x[(e_idx, d, s)] = model.NewBoolVar(f"x_{e_idx}_{d}_{s}")

            # At most one shift per day
            if allowed:
                model.Add(sum(x[(e_idx, d, s)] for s in allowed) <= 1)

        fixed_leave_hours.append(leave_sum)

    # Hard constraint: 11h rest between consecutive days
    if forbidden_pairs:
        for e_idx in range(len(employees)):
            for i in range(len(day_nums) - 1):
                d1, d2 = day_nums[i], day_nums[i + 1]
                if d2 != d1 + 1:
                    continue
                for s1, s2 in forbidden_pairs:
                    v1 = x.get((e_idx, d1, s1))
                    v2 = x.get((e_idx, d2, s2))
                    if v1 is not None and v2 is not None:
                        model.Add(v1 + v2 <= 1)

    # Hard constraint: max consecutive working days
    window = max_consec + 1
    if len(day_nums) >= window:
        for e_idx in range(len(employees)):
            for i in range(len(day_nums) - window + 1):
                chunk = day_nums[i : i + window]
                # Only enforce when days are contiguous
                if chunk[-1] - chunk[0] != window - 1:
                    continue
                vars_in_window = [
                    x[(e_idx, d, s)]
                    for d in chunk
                    for s in all_work_codes
                    if (e_idx, d, s) in x
                ]
                if len(vars_in_window) > max_consec:
                    model.Add(sum(vars_in_window) <= max_consec)

    objective_terms: list[cp_model.LinearExpr] = []

    # Staffing coverage constraints (with soft slack so infeasible teams still get a best-effort plan)
    for d in day_nums:
        info = day_info_by_num[d]
        if not info.get("isOpen"):
            continue
        dow = int(info.get("dow", 1))
        if dow in (0, 6):
            day_vars = [
                x[(e_idx, d, s)]
                for e_idx in range(len(employees))
                for s in weekend_shifts
                if (e_idx, d, s) in x
            ]
            pharm_vars = [
                x[(e_idx, d, s)]
                for e_idx, emp in enumerate(employees)
                if _is_pharmacist(emp.get("role", ""))
                for s in weekend_shifts
                if (e_idx, d, s) in x
            ]
            target_total = min(len(employees), max(1, min_staff))
            if day_vars:
                short_total = model.NewIntVar(0, target_total, f"short_we_{d}")
                model.Add(sum(day_vars) + short_total >= target_total)
                objective_terms.append(short_total * 10000)
            if min_pharm > 0 and pharm_vars:
                target_pharm = min(min_pharm, len(pharm_vars))
                short_pharm = model.NewIntVar(0, target_pharm, f"short_ph_we_{d}")
                model.Add(sum(pharm_vars) + short_pharm >= target_pharm)
                objective_terms.append(short_pharm * 12000)
        else:
            day_vars = [
                x[(e_idx, d, s)]
                for e_idx in range(len(employees))
                for s in weekday_shifts
                if (e_idx, d, s) in x
            ]
            pharm_vars = [
                x[(e_idx, d, s)]
                for e_idx, emp in enumerate(employees)
                if _is_pharmacist(emp.get("role", ""))
                for s in weekday_shifts
                if (e_idx, d, s) in x
            ]
            if day_vars:
                short_total = model.NewIntVar(0, min_staff, f"short_wd_{d}")
                model.Add(sum(day_vars) + short_total >= min_staff)
                objective_terms.append(short_total * 10000)
                model.Add(sum(day_vars) <= max_staff_weekday)
            if min_pharm > 0 and pharm_vars:
                target_pharm = min(min_pharm, len(pharm_vars))
                short_pharm = model.NewIntVar(0, target_pharm, f"short_ph_wd_{d}")
                model.Add(sum(pharm_vars) + short_pharm >= target_pharm)
                objective_terms.append(short_pharm * 12000)
            # Enforce min/max staff per shift on weekday shifts
            for s in weekday_shifts:
                s_vars = [
                    x[(e_idx, d, s)]
                    for e_idx in range(len(employees))
                    if (e_idx, d, s) in x
                ]
                if s_vars:
                    model.Add(sum(s_vars) <= max_staff_per_shift)
                    if min_staff_per_shift > 0:
                        target_s = min(min_staff_per_shift, len(s_vars))
                        short_s = model.NewIntVar(0, target_s, f"short_{d}_{s}")
                        model.Add(sum(s_vars) + short_s >= target_s)
                        objective_terms.append(short_s * 5000)

    # Per-day employee preferences and requirements (must_work, must_off, prefer, avoid)
    for e_idx, emp in enumerate(employees):
        emp_prefs = day_prefs.get(emp["id"]) or {}
        for d in day_nums:
            pref_entry = emp_prefs.get(str(d))
            if not isinstance(pref_entry, dict):
                continue
            p_type = pref_entry.get("type")
            p_shift = pref_entry.get("shift")
            day_work_vars = [
                x[(e_idx, d, s)] for s in all_work_codes if (e_idx, d, s) in x
            ]
            if not day_work_vars:
                continue

            if p_type == "must_off":
                for v in day_work_vars:
                    model.Add(v == 0)
            elif p_type == "must_work":
                short_must = model.NewIntVar(0, 1, f"must_{e_idx}_{d}")
                model.Add(sum(day_work_vars) + short_must >= 1)
                objective_terms.append(short_must * 15000)
            elif p_type == "avoid":
                for v in day_work_vars:
                    objective_terms.append(v * 250)
            elif p_type == "prefer" and p_shift:
                target_var = x.get((e_idx, d, p_shift))
                if target_var is not None:
                    objective_terms.append((1 - target_var) * 200)

    # Minimize changes compared to existing schedule & freeze past days when in mid-month
    if minimize_changes:
        for e_idx, emp in enumerate(employees):
            emp_sched = existing_schedule.get(emp["id"]) or {}
            for d in day_nums:
                cur = emp_sched.get(str(d))
                if cur in ("U", "L"):
                    continue
                if freeze_before_day > 0 and d < freeze_before_day:
                    # Freeze past days of the current month
                    for s in all_work_codes:
                        var = x.get((e_idx, d, s))
                        if var is not None:
                            model.Add(var == (1 if cur == s else 0))
                elif cur in all_work_codes:
                    var = x.get((e_idx, d, cur))
                    if var is not None:
                        objective_terms.append((1 - var) * 800)

    # Objective: minimize deviation from FTE monthly norm hours
    max_possible_hours = int(round(base_norm * 20)) + len(day_nums) * 120 + 100
    for e_idx, emp in enumerate(employees):
        fte = float(emp.get("fte", 1) or 1)
        target_scaled = int(round(base_norm * fte * 10))
        worked_expr = sum(
            x[(e_idx, d, s)] * shift_hours_scaled[s]
            for d in day_nums
            for s in all_work_codes
            if (e_idx, d, s) in x
        )
        total_expr = worked_expr + fixed_leave_hours[e_idx]
        dev = model.NewIntVar(0, max_possible_hours, f"dev_{e_idx}")
        model.Add(dev >= total_expr - target_scaled)
        model.Add(dev >= target_scaled - total_expr)
        objective_terms.append(dev * 10)

        # Soft preference bonus/penalty
        pref = emp.get("pref", "any")
        if pref in ("R", "P"):
            other = "P" if pref == "R" else "R"
            for d in day_nums:
                v_other = x.get((e_idx, d, other))
                if v_other is not None:
                    objective_terms.append(v_other * 25)

    # Soft fairness: evenly distribute morning (R), afternoon (P), Saturday (S), etc. across employees
    if len(employees) > 1:
        shift_fairness_weights = {
            "R": 60,
            "P": 60,
            "S": 100,
        }
        for s in all_work_codes:
            s_days = [d for d in day_nums if any((e_idx, d, s) in x for e_idx in range(len(employees)))]
            if not s_days:
                continue
            counts = []
            for e_idx in range(len(employees)):
                s_vars = [x[(e_idx, d, s)] for d in s_days if (e_idx, d, s) in x]
                c_var = model.NewIntVar(0, len(s_days), f"cnt_{s}_{e_idx}")
                model.Add(c_var == sum(s_vars))
                counts.append(c_var)
            max_c = model.NewIntVar(0, len(s_days), f"max_{s}")
            min_c = model.NewIntVar(0, len(s_days), f"min_{s}")
            model.AddMaxEquality(max_c, counts)
            model.AddMinEquality(min_c, counts)
            weight = shift_fairness_weights.get(s, 60)
            objective_terms.append((max_c - min_c) * weight)

    model.Minimize(sum(objective_terms))

    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 5.0
    solver.parameters.num_search_workers = 4
    status = solver.Solve(model)

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        raise RuntimeError("Nie udało się znaleźć rozwiązania w OR-Tools.")

    result_schedule: dict[str, dict[str, str]] = {}
    changed_cells = 0
    for e_idx, emp in enumerate(employees):
        emp_id = emp["id"]
        prev_emp_sched = existing_schedule.get(emp_id) or {}
        out: dict[str, str] = dict(preserved[emp_id])
        for d in day_nums:
            d_str = str(d)
            if d_str in out:
                continue
            for s in all_work_codes:
                var = x.get((e_idx, d, s))
                if var is not None and solver.Value(var) == 1:
                    out[d_str] = s
                    break
            if prev_emp_sched.get(d_str) != out.get(d_str):
                changed_cells += 1
        result_schedule[emp_id] = out

    return {
        "schedule": result_schedule,
        "status": "OPTIMAL" if status == cp_model.OPTIMAL else "FEASIBLE",
        "solver": "ortools",
        "changedCells": changed_cells,
    }
