#!/usr/bin/env bash
# 합성 픽스처 전체 재생성·검증 파이프라인 (box 전용 환경: .venv python, node+exceljs, soffice 필요)
# 사용: bash run_all.sh  (fixtures/_gen 에서)
set -e
cd "$(dirname "$0")"
PY=${PY:-../../../.venv/bin/python}
$PY make_fixtures.py                       # PDF 8종 + expected/*.json
$PY run_parser.py                          # 참고 PoC 파서 → parsed/*.json
$PY dump_intermediate.py
$PY verify_parser.py                       # expected ↔ parsed
$PY make_groups.py expected; $PY make_groups.py parsed
diff ../groups/expected_groups.json ../groups/parsed_groups.json && echo "그룹 JSON 일치"
$PY check_reports.py                       # 경고 코드
$PY make_stress.py
$PY make_unit_cases.py
$PY verify_bjd.py
rm -rf ../xlsx ../xlsx_lo ../xlsx_raw; mkdir -p ../xlsx ../xlsx_lo
node fill_groups.mjs ../groups/expected_groups.json ../../template_blank.xlsx ../xlsx/정답
node fill_groups.mjs ../groups/stress_groups.json ../../template_blank.xlsx ../xlsx/스트레스
(cd ../xlsx && soffice --headless --convert-to xlsx --outdir ../xlsx_lo *.xlsx >/dev/null 2>&1)
$PY verify_xlsx.py
$PY dump_cells.py
$PY build_cell_mapping.py
