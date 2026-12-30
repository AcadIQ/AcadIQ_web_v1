# Attribute split proposal (needs your approval before the seed loads)

Source: `docs/SSDF-Module-2-Checklist.pdf` sections 4, 5 and 6. Nothing here is loaded yet.

**Result:** the 25 checklist attributes become **49 base attributes**.

- 12 are unchanged.
- 13 are split, giving 36 attributes.
- 1 is added (peer survey score), because the PR formula needs it and it is not in the list of 25.

Each attribute holds one number, one yes/no, one text or one date. None holds a percentage, ratio or average. An "average" time rule below only says how yearly values are combined; people still enter yearly figures.

## How to read the tables

- **From** is the checklist row number (1 to 25, in the order of section 4). "unchanged" means not split.
- **NAAC** is the criterion only. The checklist says the metric numbers are not confirmed.
- **\*** means not confirmed: the checklist does not fully say this. See the questions at the end.
- Source is `college` unless the column says `external`.

## 1. Base attributes

### Students

| Code | Name | Unit | Value type | Time rule | Source | NIRF | NAAC | From |
|---|---|---|---|---|---|---|---|---|
| STU_INTAKE_UG_COUNT | Sanctioned intake, all UG programmes | count | count | previous_year | college | TLR.SS (NT), TLR.FSR | 2 | 1 |
| STU_INTAKE_PG_COUNT | Sanctioned intake, all PG programmes | count | count | previous_year | college | TLR.SS (NT), TLR.FSR | 2 | 1 |
| STU_ENROLLED_UG_COUNT | Students enrolled, all UG programmes and years | count | count | previous_year | college | TLR.SS (NE), TLR.FSR | 2 | 2 |
| STU_ENROLLED_PG_COUNT | Students enrolled, all PG programmes and years | count | count | previous_year | college | TLR.SS (NE), TLR.FSR | 2 | 2 |
| STU_DOCTORAL_COUNT | Doctoral students enrolled | count | count | previous_year | college | TLR.SS (Np), TLR.FSR | 2 / 3 | 3, unchanged |
| STU_WOMEN_COUNT | Women students | count | count | previous_year | college | OI.WD | 7 | 4 |
| STU_TOTAL_COUNT | All students (used with women students) | count | count | previous_year | college | OI.WD | 7 | 4 |
| STU_OTHER_STATE_COUNT | Students from other states | count | count | previous_year | college | OI.RD | 2 | 5 |
| STU_OTHER_COUNTRY_COUNT | Students from other countries | count | count | previous_year | college | OI.RD | 2 | 5 |
| STU_FEE_WAIVER_COUNT | Students with full tuition reimbursement or waiver | count | count | previous_year | college | OI.ESCS | 5 | 6, unchanged |
| FACIL_RAMP_LIFT_YN* | Ramps or lifts for access to classrooms | yes/no | boolean | current | college | OI.PCS | 4 / 7 | 7 |
| FACIL_WASHROOM_YN* | Washrooms friendly to physically challenged people | yes/no | boolean | current | college | OI.PCS | 4 / 7 | 7 |
| FACIL_SIGNAGE_YN* | Accessible signage | yes/no | boolean | current | college | OI.PCS | 4 / 7 | 7 |

### Faculty

| Code | Name | Unit | Value type | Time rule | Source | NIRF | NAAC | From |
|---|---|---|---|---|---|---|---|---|
| FAC_REGULAR_COUNT | Full-time regular faculty | count | count | previous_year | college | TLR.FSR (F) | 2 | 8, unchanged |
| FAC_CONTRACT_COUNT | Contract or ad hoc faculty who taught both semesters | count | count | previous_year | college | TLR.FSR | 2 | 9, unchanged |
| FAC_PHD_COUNT | Faculty with PhD or equivalent | count | count | previous_year | college | TLR.FQE (FQ) | 2 | 10, unchanged |
| FAC_EXP_UPTO8_COUNT | Faculty with experience up to 8 years | count | count | previous_year | college | TLR.FQE (F1) | 2 | 11 |
| FAC_EXP_8TO15_COUNT | Faculty with experience over 8 and up to 15 years | count | count | previous_year | college | TLR.FQE (F2) | 2 | 11 |
| FAC_EXP_OVER15_COUNT | Faculty with experience over 15 years | count | count | previous_year | college | TLR.FQE (F3) | 2 | 11 |
| FAC_WOMEN_COUNT | Women faculty, including women in senior administrative roles | count | count | previous_year | college | OI.WD | 2 / 6 / 7 | 12, unchanged |

### Finance

| Code | Name | Unit | Value type | Time rule | Source | NIRF | NAAC | From |
|---|---|---|---|---|---|---|---|---|
| FIN_CAPEX_AMT | Capital expenditure for the year, excluding new buildings | rupees | amount | 3_year_average | college | TLR.FRU (BC) | 4 / 6 | 13, unchanged |
| FIN_OPEX_AMT | Operational expenditure for the year, excluding hostel | rupees | amount | 3_year_average | college | TLR.FRU (BO) | 4 / 6 | 14, unchanged |

### Curriculum

| Code | Name | Unit | Value type | Time rule | Source | NIRF | NAAC | From |
|---|---|---|---|---|---|---|---|---|
| CUR_ONLINE_COURSE_COUNT* | Courses whose syllabus and exams were completed online | count | count | previous_year | college | TLR.OE | 1 / 2 | 15 |
| CUR_SWAYAM_COURSE_COUNT* | SWAYAM courses taken up | count | count | previous_year | college | TLR.OE | 1 / 2 | 15 |
| CUR_SWAYAM_STUDENT_COUNT* | Students who took part in SWAYAM | count | count | previous_year | college | TLR.OE | 1 / 2 | 15 |
| CUR_MULTI_ENTRY_EXIT_YN | Multiple entry and exit implemented | yes/no | boolean | current | college | TLR.MIR (MEE) | 1 / 7 | 16 |
| CUR_IKS_YN | Indian knowledge system courses introduced | yes/no | boolean | current | college | TLR.MIR (IKS) | 1 / 7 | 16 |
| CUR_IKS_COURSE_COUNT | Number of Indian knowledge system courses | count | count | current | college | TLR.MIR | 1 / 7 | 16 |
| CUR_REGLANG_YN | Courses offered in regional languages | yes/no | boolean | current | college | TLR.MIR (RL) | 1 / 7 | 16 |
| CUR_REGLANG_COURSE_COUNT | Number of courses offered in regional languages | count | count | current | college | TLR.MIR | 1 / 7 | 16 |
| CUR_SUSTAIN_LIVING_YN | Sustainable living practices | yes/no | boolean | current | college | TLR.MIR (SLP) | 1 / 7 | 16 |

### Outcomes

| Code | Name | Unit | Value type | Time rule | Source | NIRF | NAAC | From |
|---|---|---|---|---|---|---|---|---|
| OUT_PASSED_ON_TIME_COUNT | Students passing university exams within programme time | count | count | 3_year_average | college | GO.GUE | 2 | 17 |
| OUT_BATCH_INTAKE_COUNT | Approved intake of that same batch | count | count | 3_year_average | college | GO.GUE | 2 | 17 |
| OUT_PHD_AWARDED_COUNT | PhDs awarded | count | count | 3_year_average | college | GO.GPHD | 3 | 18, unchanged |

### Research

| Code | Name | Unit | Value type | Time rule | Source | NIRF | NAAC | From |
|---|---|---|---|---|---|---|---|---|
| RES_FUNDING_AMT | Research funding received | rupees | amount | 3_year_average | college | RP.FPPP (RF) | 3 | 19, unchanged |
| RES_CONSULTANCY_AMT | Consultancy income actually received | rupees | amount | 3_year_average | college | RP.FPPP (CF) | 3 | 20, unchanged |
| RES_EDP_INCOME_AMT | Executive and management development programme income | rupees | amount | 3_year_average | college | RP.FPPP (EP) | 3 | 21, unchanged |
| RES_PUB_WEIGHTED_COUNT | Publications, weighted | count | count | 3_year_total | external | RP.PU (P), RP.QP | 3 | 22 |
| RES_PUB_RETRACTED_COUNT | Retracted publications | count | count | 3_year_total | external | RP.PU (Pret) | 3 | 22 |
| RES_CITATION_COUNT | Citations | count | count | 3_year_total | external | RP.QP (CC) | 3 | 22 |
| RES_CITATION_TOP25_COUNT | Citations in the top 25 percentile | count | count | 3_year_average | external | RP.QP (TOP25P) | 3 | 22 |
| RES_CITATION_RETRACTED_COUNT | Retracted citations | count | count | 3_year_total | external | RP.QP (Cret) | 3 | 22 |
| RES_PATENT_GRANTED_COUNT | Patents granted | count | count | 3_year_total | external | RP.IPR (PG) | 3 | 23 |
| RES_PATENT_PUBLISHED_COUNT | Patents published | count | count | 3_year_total | external | RP.IPR (PP) | 3 | 23 |

The weighted publication figure may not be a whole number. If so, the seed should not restrict it to integers.

### Institution

| Code | Name | Unit | Value type | Time rule | Source | NIRF | NAAC | From |
|---|---|---|---|---|---|---|---|---|
| INS_ACCRED_STATUS | Accreditation status | text | text | current | college | PR | Output of NAAC | 24 |
| INS_ACCRED_RESULT | Accreditation result | text | text | current | college | PR | Output of NAAC | 24 |
| INS_ACCRED_DATE* | Date of the accreditation result | date | date | current | college | PR | Output of NAAC | 24 |
| INS_PEER_SURVEY_SCORE* | Peer and employer survey score (NIRF supplies it) | count | amount | current | external | PR (Survey) | none | added |
| INS_AISHE_CODE | AISHE code | text | text | current | college | Institution details | Needed before applying | 25 |

The rest of row 25 (name, address, category) already lives in the College profile, so it is not repeated here.

## 2. Derived values

The checklist lists 9. Two of them hold two numbers each (BC/BO, and other states/countries), so they become 11. Eight more are needed to replace percentages and totals. That gives 19.

### The checklist's 9

| Code | Name | Formula | Unit | Time rule |
|---|---|---|---|---|
| STU_STRENGTH_N | Total student strength for ratio (N) | STU_INTAKE_TOTAL + STU_DOCTORAL_COUNT | count | previous_year |
| FAC_STUDENT_RATIO | Faculty-student ratio | FAC_COUNTED / STU_STRENGTH_N | ratio | previous_year |
| FAC_REQUIRED_FRQ | Higher of required (1:15) or actual faculty | larger of STU_STRENGTH_N / 15 and FAC_COUNTED | count | previous_year |
| FAC_PHD_PCT | Percentage of faculty with PhD | FAC_PHD_COUNT / FAC_REQUIRED_FRQ x 100 | percent | previous_year |
| STU_WOMEN_PCT | Percentage of women students | STU_WOMEN_COUNT / STU_TOTAL_COUNT x 100 | percent | previous_year |
| FAC_WOMEN_PCT | Percentage of women faculty | FAC_WOMEN_COUNT / FAC_COUNTED x 100 | percent | previous_year |
| STU_OTHER_STATE_SHARE | Share of students from other states | STU_OTHER_STATE_COUNT / STU_ENROLLED_TOTAL | ratio | previous_year |
| STU_OTHER_COUNTRY_SHARE | Share of students from other countries | STU_OTHER_COUNTRY_COUNT / STU_ENROLLED_TOTAL | ratio | previous_year |
| FIN_CAPEX_PER_STU | Capital spend per student (BC) | yearly FIN_CAPEX_AMT / STU_ENROLLED_TOTAL, averaged over 3 years | rupees per student | 3_year_average |
| FIN_OPEX_PER_STU | Operational spend per student (BO) | yearly FIN_OPEX_AMT / STU_ENROLLED_TOTAL, averaged over 3 years | rupees per student | 3_year_average |
| STU_FEE_WAIVER_PCT | Percentage of students with full tuition waiver | STU_FEE_WAIVER_COUNT / STU_ENROLLED_TOTAL x 100 | percent | previous_year |

### Extra ones needed

| Code | Name | Formula | Unit | Time rule |
|---|---|---|---|---|
| STU_INTAKE_TOTAL | Total sanctioned intake (NT) | UG intake + PG intake | count | previous_year |
| STU_ENROLLED_TOTAL | Total students enrolled (NE) | UG enrolled + PG enrolled | count | previous_year |
| FAC_COUNTED* | Faculty counted (F) | FAC_REGULAR_COUNT + FAC_CONTRACT_COUNT | count | previous_year |
| FAC_EXP_UPTO8_SHARE* | Fraction of faculty up to 8 years (F1) | FAC_EXP_UPTO8_COUNT / FAC_COUNTED | ratio | previous_year |
| FAC_EXP_8TO15_SHARE* | Fraction of faculty 8 to 15 years (F2) | FAC_EXP_8TO15_COUNT / FAC_COUNTED | ratio | previous_year |
| FAC_EXP_OVER15_SHARE* | Fraction of faculty over 15 years (F3) | FAC_EXP_OVER15_COUNT / FAC_COUNTED | ratio | previous_year |
| OUT_PASS_PCT | Percentage passing in time (Ng) | OUT_PASSED_ON_TIME_COUNT / OUT_BATCH_INTAKE_COUNT x 100 | percent | 3_year_average |
| CUR_SWAYAM_STU_PCT* | Percentage of students in SWAYAM | CUR_SWAYAM_STUDENT_COUNT / STU_ENROLLED_TOTAL x 100 | percent | previous_year |

## 3. Can all 18 NIRF formulas be expressed?

Yes, structurally: every parameter has an attribute, a derived value or a section score. Some are still not confirmed. Each parameter gets its own symbol.

| Formula | Text | Parameters | Status |
|---|---|---|---|
| SS | f(NT, NE) x 15 + f(Np) x 5 | STU_INTAKE_TOTAL, STU_ENROLLED_TOTAL, STU_DOCTORAL_COUNT | OK |
| FSR | 25 x [15 x (F / N)]; zero below 1:50 | FAC_COUNTED, STU_STRENGTH_N | Contract faculty rule not confirmed (question 1) |
| FQE | FQ + FE; FQ = 10 x (FRA / 95), capped at 10; FE = 3 min(3F1,1) + 3 min(3F2,1) + 4 min(3F3,1) | FAC_PHD_PCT, three experience shares | FRA uses the higher of required or actual faculty. Band denominator not confirmed |
| FRU | 5 f(BC) + 15 f(BO) | FIN_CAPEX_PER_STU, FIN_OPEX_PER_STU | OK |
| OE | f(OE) | CUR_ONLINE_COURSE_COUNT, CUR_SWAYAM_COURSE_COUNT, CUR_SWAYAM_STU_PCT | **Not confirmed**: the items are not spelled out |
| MIR | 5 x (MEE + IKS + RL + SLP) | four yes/no attributes | **Not confirmed**: four yes/no answers times 5 gives 20, but MIR is worth 5 marks |
| PU | 35 f(P / FRQ) - 7.5 f(Pret) | RES_PUB_WEIGHTED_COUNT, FAC_REQUIRED_FRQ, RES_PUB_RETRACTED_COUNT | OK |
| QP | 20 f(CC / FRQ) + 20 f(TOP25P / P) - 5 f(Cret) | RES_CITATION_COUNT, FAC_REQUIRED_FRQ, RES_CITATION_TOP25_COUNT, RES_PUB_WEIGHTED_COUNT, RES_CITATION_RETRACTED_COUNT | OK (NIRF 2025 Overall wins over the section 5 version) |
| IPR | 10 f(PG) + 5 f(PP) | two patent counts | OK |
| FPPP | 5 f(RF) + 5 f(CF) + 5 f(EP) | three amounts, 3_year_average | OK |
| GUE | 60 x min(Ng / 80, 1) | OUT_PASS_PCT | OK |
| GPHD | 40 f(Nphd) | OUT_PHD_AWARDED_COUNT | OK |
| RD | 25 x other-state share + 5 x other-country share | two shares | Denominator: question 3 |
| WD | 15 x (NWS / 50) + 15 x (NWF / 20) | STU_WOMEN_PCT, FAC_WOMEN_PCT | **Not confirmed**: the Overall document does not print the formula |
| ESCS | 20 f(Nesc) | STU_FEE_WAIVER_PCT | OK |
| PCS | 20 for full facilities, else proportional | three facility yes/no | **Not confirmed**: facility list |
| PR | 70% peer perception + 30% accreditation (universities) | INS_PEER_SURVEY_SCORE, INS_ACCRED_RESULT | **Not confirmed**: no rule turns a text result into marks |
| Overall | 0.30 TLR + 0.30 RP + 0.20 GO + 0.10 OI + 0.10 PR | five section scores (framework nodes), one symbol each | OK |

## 4. Questions for you

| # | Question | Recommendation |
|---|---|---|
| 1 | Do contract faculty count in F? The checklist's derived values use regular faculty only; section 6 says contract faculty are "counted with the rule above". | Count them (FAC_COUNTED), mark not confirmed. FAC_PHD_COUNT, the experience bands and FAC_WOMEN_COUNT would then cover the same people. |
| 2 | Intake and enrolment are "per programme". Keep UG and PG totals only? | Yes. A per-programme breakdown needs a data design change; leave it for later. |
| 3 | Which "students" divides the region, waiver and spend figures: UG + PG, or also doctoral? | UG + PG (section 5). |
| 4 | Enter "all students" for the women percentage, or compute it as UG + PG + doctoral? | Enter it, as the checklist asks for "women and total". Computing it is safer if you confirm it means the same people. |
| 5 | Which facilities make up the physically challenged list? The three above come from the visible part of NAAC 7.1.7, which is cut off; NIRF's own questions are not in the checklist. | Load the three as not confirmed; add the rest from the official forms. |
| 6 | What exactly does Online Education ask for? The three counts above are my proposal. | Load as not confirmed; check against the NIRF data form. |
| 7 | Keep both yes/no and a course count for IKS and regional language? | Yes. The checklist asks for both and the formula uses the yes/no. |
| 8 | Is the approved intake for pass percentage a separate figure from this year's intake? | Yes, keep OUT_BATCH_INTAKE_COUNT, because it belongs to the batch that graduated. |
| 9 | Accreditation "date": date of result, or valid-until date? | Date of result. |
| 10 | Seed the peer survey score? It is not one of the 25, and there is no "score" unit. | Yes, as external with unit count. Add a "score" unit if you prefer. |
| 11 | Row 25: keep only the AISHE code as an attribute, with name, address and category in the College profile? | Yes. |
| 12 | The checklist's final check says "25 attributes" and "9 derived values". The seed would load 49 and 19. Is that accepted? | Yes. Update the check to these numbers. |
