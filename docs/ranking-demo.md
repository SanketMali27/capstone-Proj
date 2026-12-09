# FoodBridge ranking method and demo

FoodBridge exposes two separate operational rankings for human donations. Neither score is a food-safety or freshness assessment, and neither ranking allocates, reserves, divides, or claims a donation. A donation may therefore appear in several NGOs' feeds at once; the existing request and claim workflow remains the allocation mechanism.

## Layer A: global priority

For every eligible donation `d` and NGO `n`, the backend evaluates that pair and calculates:

```text
S0(d,n) = 0.35 FW + 0.30 FD + 0.20 FL + 0.10 FQ + 0.05 FP
G(d) = max S0(d,n), for each eligible NGO n
```

The winning pair's factor details are retained in `priorityFactors`; `priorityScore` stores `G(d)`. No winning NGO identity or another NGO's requirements are returned in feeds. With no eligible NGO pair, `priorityScore` is zero and `priorityFactors.hasEligibleNgo` is false with `eligiblePairCount` zero. A zero score for an eligible pair is distinguishable because `hasEligibleNgo` is true.

## Layer B: NGO personalised match

The NGO feed calculates the same factors using only that authenticated NGO's location, its active requirements and its own outstanding demand. The NGO's saved weights are normalized to 100.00 and applied as:

```text
Sn(d) = sum(normalized NGO weight[k] × factor[k])
```

This score is returned as `personalScore`, with the NGO's own factor details in `personalFactors` and applied weights in `appliedWeights`. Changing one NGO's preferences cannot change another NGO's calculation or the global score. The default NGO feed sorts by personalised match. `sortBy=priority` selects the separate global score.

## Factors and eligibility

All factors are between zero and 100.

| Factor | Formula / policy |
|---|---|
| Waiting time (`FW`) | `min(100, max(0, minutes(now − createdAt) / 1440 × 100))` |
| Demand match (`FD`) | 100 if at least one owned, active, food-type, item (when specified), and unit compatible requirement has positive outstanding demand; otherwise 0. Pair eligibility requires a compatible requirement, so eligible NGO pairs have `FD=100`. |
| Distance (`FL`) | `max(0, 100 × (1 − HaversineKm / 50))`; distance above 50 km or invalid coordinates makes the pair ineligible. GeoJSON coordinates use `[longitude, latitude]`. |
| Quantity suitability (`FQ`) | `100 × min(donation quantity, aggregate outstanding demand) / max(donation quantity, aggregate outstanding demand)`. Both quantities must be positive and use the same unit. |
| Pickup readiness (`FP`) | 100 when pickup has started; otherwise `max(0, 100 × (1 − hours until pickup / 24))`. A missing/invalid start or expired/invalid window makes the pair ineligible. |

Outstanding demand for each matching requirement is `max(0, quantityRequired − quantityFulfilled)`; compatible records are summed. No conversions between kg, litres, portions, or boxes are performed. A pair also fails eligibility when a listing is unavailable, expired (24-hour listing limit), mismatched to the donor-declared recipient type, missing a critical field, or outside 50 km. Invalid values are not imputed. One fixed `now` is used per ranking pass.

Preferences accept five finite numbers from 0 through 100, reject unknown keys and all-zero totals, and normalize accepted weights to exactly 100.00. Invalid writes return HTTP 400 and leave the previous settings intact. Ties are resolved by older listing creation time, then ascending donation ID. Urgency remains a label derived from the global score.

## Isolated development demo

Configure the backend development database in `backend/.env`, then run:

```powershell
cd backend
$env:FOODBRIDGE_ENABLE_DEMO_SEED = '1'
node seed-ranking-demo.js
```

The script upserts only the dedicated demo emails and fixed demo listing/requirement IDs. It does not clear or modify unrelated collections or users. It prints actual personalized scores and the global ordering calculated by the production scoring functions. To reproduce the fixed-time tables without connecting to MongoDB or writing records, run:

```powershell
cd backend
node seed-ranking-demo.js --evaluate
```

The evaluation uses the production scoring functions and fixed reference time `2026-01-01T12:00:00Z`; it does not seed the database. The seeded accounts use the development-only password `FoodBridgeDemoOnly!26`:

| Account | Email | Preference profile |
|---|---|---|
| NGO A | `demo-ngo-a@foodbridge-demo.local` | Waiting 10%, demand 10%, distance 70%, quantity 5%, pickup 5% |
| NGO B | `demo-ngo-b@foodbridge-demo.local` | Waiting 10%, demand 70%, distance 5%, quantity 10%, pickup 5% |
| NGO C | `demo-ngo-c@foodbridge-demo.local` | Waiting 60%, demand 15%, distance 10%, quantity 5%, pickup 10% |
| Restaurants 1–3 | `demo-restaurant-1@foodbridge-demo.local` through `demo-restaurant-3@foodbridge-demo.local` | Not used for feed ranking |

These credentials are for local evaluation only; do not deploy them to a production database. Log in through the normal app as each NGO. Use the same authenticated token to compare personalized and global orders:

```powershell
curl.exe -H "Authorization: Bearer <token>" "http://localhost:5000/api/food?sortBy=personal"
curl.exe -H "Authorization: Bearer <token>" "http://localhost:5000/api/food?sortBy=priority"
```

### Snapshot of computed results

The following scores were calculated by `calculatePersonalizedScore` and `calculateRedistributionPriority` with a fixed ranking time of `2026-01-01T12:00:00Z`; donation ages in the seed are relative to its run time, so a newly seeded run prints the current exact scores. The fixed-time snapshot makes the table reproducible and makes the three different first-place results clear.

| Rank | NGO A: distance preference | Score | NGO B: demand preference | Score | NGO C: waiting-time preference | Score |
|---:|---|---:|---|---:|---|---:|
| 1 | Demo Rice Batch 20 | 95.36 | Demo Rice Batch 80 | 97.50 | Demo Rice Batch 55 | 89.54 |
| 2 | Demo Rice Batch 110 | 90.64 | Demo Rice Batch 110 | 93.26 | Demo Rice Batch 80 | 85.98 |
| 3 | Demo Rice Batch 50 | 86.76 | Demo Rice Batch 55 | 92.87 | Demo Rice Batch 20 | 81.33 |
| 4 | Demo Rice Batch 80 | 85.78 | Demo Rice Batch 20 | 89.36 | Demo Rice Batch 110 | 76.93 |
| 5 | Demo Rice Batch 35 | 84.84 | Demo Rice Batch 35 | 88.13 | Demo Rice Batch 35 | 61.56 |
| 6 | Demo Rice Batch 55 | 38.68 | Demo Rice Batch 50 | 87.52 | Demo Rice Batch 50 | 49.55 |

The same six donation records are eligible for all three NGOs. Their different locations, quantities, waiting times, pickup starts and the NGOs' different outstanding quantities produce different personalized orders. `FD` is binary and, by definition, 100 for every eligible pair; NGO B's displayed demand weight therefore contributes the same amount to all its eligible candidates. Its quantity-fit weight and the other factor differences still produce the demonstrated ordering. This is a consequence of the specified binary-demand formula and eligibility rule.

The global ordering for the same fixed-time fixture is independent of all three preference profiles:

| Rank | Donation | Global score |
|---:|---|---:|
| 1 | Demo Rice Batch 80 | 93.33 |
| 2 | Demo Rice Batch 20 | 86.96 |
| 3 | Demo Rice Batch 110 | 83.52 |
| 4 | Demo Rice Batch 55 | 82.62 |
| 5 | Demo Rice Batch 35 | 76.62 |
| 6 | Demo Rice Batch 50 | 69.92 |

The global score is the maximum fixed-weight score across eligible NGO pairs, so its factor breakdown is the winning pair's factor set. It does not reveal which NGO won.

**Only run the following when you intend to delete the demo accounts and data. Do not run it after seeding if you plan to log in.** Run this reset separately from the seed command:

```powershell
cd backend
$env:FOODBRIDGE_ENABLE_DEMO_SEED = '1'
node seed-ranking-demo.js --reset
```

The reset path deletes only the three demo NGO accounts, three demo restaurant accounts, three fixed requirement IDs, and six fixed donation IDs created by this script.

## Evaluation boundary

The standalone Python methodology evaluation and its 55 tests are independent of this MERN app. They do not test these Express routes, MongoDB persistence, or the React frontend. Application-level coverage is provided by the backend Node tests and frontend production build reported for the current repository state.
