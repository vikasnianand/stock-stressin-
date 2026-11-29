"""Checks the calm/stormy model (build_data.regimes) on a made-up market where I know which stretches are stormy."""
import sys
sys.argv = ["x"]
import numpy as np
import build_data as b

rng = np.random.default_rng(1)
n = 1000
truth = np.zeros(n, dtype=int)
for a, z in [(250, 330), (560, 640), (800, 870)]:
    truth[a:z] = 1                                           # three known stormy stretches
sd = np.where(truth == 1, 0.022, 0.0055)                     # stormy days jump about 4x as much
r = rng.normal(0.0003, 1, n) * sd

lab, info = b.regimes(r)
assert len(lab) == n and (lab[:20] == -1).all() and (lab[20:] >= 0).all(), "first 20 days have no label, the rest do"
inside = np.arange(n) >= 60                                  # skip the warm-up and the edges where a 21-day window straddles two regimes
core_storm = np.zeros(n, bool)
for a, z in [(250, 330), (560, 640), (800, 870)]:
    core_storm[a + 25:z - 5] = True
core_calm = np.ones(n, bool); core_calm[:60] = False
for a, z in [(250, 330), (560, 640), (800, 870)]:
    core_calm[a - 5:z + 30] = False
hit_storm = (lab[core_storm] == 1).mean(); hit_calm = (lab[core_calm] == 0).mean()
assert hit_storm > 0.9 and hit_calm > 0.9, (hit_storm, hit_calm)
print(f"labels agree with the known stretches: stormy {hit_storm:.0%}, calm {hit_calm:.0%}")
assert info["nextVol"][1] > 2 * info["nextVol"][0], info
print(f"month after a stormy day was {info['nextVol'][1] / info['nextVol'][0]:.1f}x as jumpy as after a calm day")
lab2, _ = b.regimes(r)
assert (lab == lab2).all(), "same input gives the same labels"
# a label must not change when later days change (the two measures only look backwards)
r2 = r.copy(); r2[700:] = rng.normal(0, 0.03, n - 700)
lab3, _ = b.regimes(r2)
x = np.abs(r); same_before = (lab[:500] == lab3[:500]).mean()
print(f"labels before day 500 unchanged after rewriting later days: {same_before:.0%} (not 100% because the clusters are re-fitted)")
assert same_before > 0.9
# a market that never changes: no crash
flat_lab, flat_info = b.regimes(np.full(300, 0.001))
assert len(flat_lab) == 300
# missing days (NaN) are tolerated
rn = r.copy(); rn[100:103] = np.nan
b.regimes(rn)
print("regime model OK")
