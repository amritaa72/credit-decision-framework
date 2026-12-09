# Feature Inventory & Data Dictionary (`operational-v1`)

> Dataset source: **Home Credit Default Risk** (`application_train.csv`, 307,511 records; stratified splits 60% train / 20% val / 20% test with `n_test = 61,503`).
> Operational schema (`ApplicationData`, `extra="forbid"`) intentionally excludes demographic protected attributes and opaque external credit scores (`EXT_SOURCE_1/2/3`) from live inference while preserving evaluation-only fairness analysis on isolated datasets.

## 1. Operational Features (`24` Raw Submitted Fields + Derived Financial Ratios)

| Field | Category | Purpose | Proxy Risk | Retention Policy |
|---|---|---|---|---|
| `NAME_CONTRACT_TYPE` | Loan Structure | Product risk profile (`Cash loans` / `Revolving loans`) | Low | Active + 7y audit |
| `AMT_CREDIT` | Loan Structure | Exposure & affordability principal | Low | Active + 7y audit |
| `AMT_INCOME_TOTAL` | Financial Capacity | Declared annual income for repayment ability | Medium | Active + 7y audit |
| `AMT_ANNUITY` | Financial Capacity | Periodic loan annuity payment burden | Low | Active + 7y audit |
| `AMT_GOODS_PRICE` | Loan Structure | Collateral / underlying goods value | Low | Active + 7y audit |
| `CNT_CHILDREN` | Household | Dependent count | Medium (Age/Family) | Active + 7y audit |
| `CNT_FAM_MEMBERS` | Household | Total household size for per-capita context | Medium (Marital/Age) | Active + 7y audit |
| `FLAG_OWN_CAR` | Assets | Vehicle ownership (`Y` / `N`) | Medium | Active + 7y audit |
| `OWN_CAR_AGE` | Assets | Vehicle age in years (0 when no car owned) | Low | Active + 7y audit |
| `FLAG_OWN_REALTY` | Assets | Real-estate / property ownership (`Y` / `N`) | Medium (Age) | Active + 7y audit |
| `NAME_INCOME_TYPE` | Employment | Employment / income source category | High (Age/Gender) | Active + 7y audit |
| `DAYS_EMPLOYED` | Employment | Days in current employment (negative historical offset; 365243 treated as unemployed/pension sentinel) | High (Age) | Active + 7y audit |
| `OCCUPATION_TYPE` | Employment | Occupation group | High (Gender) | Active + 7y audit |
| `ORGANIZATION_TYPE` | Employment | Employer sector | High (Gender/Age) | Active + 7y audit |
| `NAME_EDUCATION_TYPE` | Socioeconomic | Highest educational qualification | Medium | Active + 7y audit |
| `NAME_FAMILY_STATUS` | Household | Marital / family status | High (Gender/Age) | Active + 7y audit |
| `NAME_HOUSING_TYPE` | Residential | Housing situation (`House / apartment`, `Rented apartment`, etc.) | Medium | Active + 7y audit |
| `DAYS_ID_PUBLISH` | Identity Hygiene | Days since current ID document was issued (negative offset) | Medium (Age) | Active + 7y audit |
| `FLAG_WORK_PHONE` | Contactability | Work phone verification indicator (`0`/`1`) | Low | Active + 7y audit |
| `FLAG_PHONE` | Contactability | Home phone verification indicator (`0`/`1`) | Low | Active + 7y audit |
| `FLAG_EMAIL` | Contactability | Email verification indicator (`0`/`1`) | Medium (Age) | Active + 7y audit |
| `REGION_RATING_CLIENT` | Geography | Regional tier rating (`1`, `2`, `3`) | High (Location/Proxy) | Active + 7y audit |
| `REG_CITY_NOT_WORK_CITY` | Geography | Whether registered city differs from working city (`0`/`1`) | Medium | Active + 7y audit |
| `LIVE_CITY_NOT_WORK_CITY` | Geography | Whether residence city differs from working city (`0`/`1`) | Medium | Active + 7y audit |

Derived ratios computed inside `ml/predict/service.py` during feature engineering:
- `CREDIT_INCOME_RATIO = AMT_CREDIT / AMT_INCOME_TOTAL`
- `ANNUITY_INCOME_RATIO = AMT_ANNUITY / AMT_INCOME_TOTAL`
- `CREDIT_GOODS_RATIO = AMT_CREDIT / AMT_GOODS_PRICE`

## 2. Restricted / Excluded Attributes (Never Sent to Live Inference)

| Field | Classification | Purpose / Treatment |
|---|---|---|
| `CODE_GENDER` | Restricted Protected Attribute | Blocked at schema layer (`extra="forbid"`); used exclusively in offline fairness auditing |
| `DAYS_BIRTH` | Restricted Protected Attribute | Blocked at schema layer (`extra="forbid"`); used exclusively in offline age-band fairness & proxy auditing |
| `EXT_SOURCE_1/2/3` | Excluded Opaque External Scores | Excluded from `operational-v1` due to undocumented external provenance; retained only in `benchmark_ext` comparison experiments |

## 3. Data Minimisation Comparison (`L10`)

- **Full operational set (27 features: 24 raw + 3 ratios)**: `HistGradientBoosting` `ROC-AUC = 0.6824`, `PR-AUC = 0.1644`.
- **Minimised Top-9 feature set**: Tested in `ml/monitoring/experiments.py` (`ROC-AUC = 0.6638`, `DI = 0.6652`) and surfaced in `/privacy` and `/monitoring` to support necessity reviews rather than blindly equating SHAP rank with legal necessity.
