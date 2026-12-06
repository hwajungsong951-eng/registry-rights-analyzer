// P5: 파일 단위 추출 JSON → 소유자(차주) 시트 그룹 + 경고 리포트.
// 정답 구현: fixtures/_gen/make_groups.py (규칙이 모호하면 이 파일을 따른다).
// 참조: 설계안 v4 §5.4·5.5·5.7·6.1·6.4·6.5, docs/phases/P5.md §11.

const norm = (text) => String(text == null ? '' : text).replace(/\s+/g, '');

/** 추출 JSON 의 파일 식별자(확장자 제거). 그룹·리포트 키로 쓴다. */
export function fileKey(extraction) {
  const raw = (extraction && (extraction.file || extraction.filename)) || '';
  return String(raw).replace(/\.pdf$/i, '');
}

/**
 * 소유자 키. 개인 = ('P', 성명 공백제거, 식별번호 앞 6자리),
 * 법인 = ('C', 법인등록번호 13자리 전체). 주소·상호는 키가 아니다.
 */
export function ownerKey(owner) {
  if (!owner) return null;
  if (owner.is_corp) return ['C', owner.id];
  return ['P', norm(owner.name), String(owner.id || '').slice(0, 6)];
}

function compareKeys(a, b) {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const left = String(a[i]);
    const right = String(b[i]);
    if (left === right) continue;
    return left < right ? -1 : 1;
  }
  return a.length - b.length;
}

const keyId = (key) => JSON.stringify(key);

function fileOwnerKey(doc) {
  const owners = (doc && doc.owner_auto) || [];
  if (owners.length === 1) return ownerKey(owners[0]);
  return ['SET', ...owners.map(ownerKey).sort(compareKeys)];
}

function displayOwner(doc) {
  const owners = doc.owner_auto || [];
  if (owners.length === 1 && !owners[0].share) return owners[0].current_name;
  return owners
    .map((owner) => `${owner.current_name}(${owner.share || '?'})`)
    .join(', ');
}

function sheetTitle(doc) {
  const names = (doc.owner_auto || []).map((owner) => owner.current_name);
  if (names.length === 1) return names[0];
  if (names.length < 4) return names.join('·');
  return `${names[0]} 외 ${names.length - 1}명`;
}

function parseIso(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function addMonths(iso, months) {
  const date = parseIso(iso);
  if (!date) return null;
  const total = date.y * 12 + (date.m - 1) + months;
  const year = Math.floor(total / 12);
  const month = (total % 12) + 1;
  const day = Math.min(date.d, daysInMonth(year, month));
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

const toIso = (text) => String(text || '').replace(/\./g, '-').replace(/-$/, '');

/**
 * 열람일 + 달력 N개월 < 실행일 인가. (경계: 같으면 false)
 * @param {string} view 'YYYY.MM.DD.' 또는 'YYYY-MM-DD'
 * @param {string} runDate 'YYYY-MM-DD'
 */
export function viewOlderThanMonths(view, runDate, months = 3) {
  const viewIso = toIso(view);
  const runIso = toIso(runDate);
  const threshold = addMonths(viewIso, months);
  if (!threshold || !parseIso(runIso)) return false;
  return runIso > threshold;
}

/**
 * P7 수동 보정: PDF를 다른 시트 제목으로 옮긴 그룹 계획을 만든다.
 * P5 재실행 시 groupFiles(docs, { groups }) 로 넘긴다.
 * @param {{title:string, files:string[]}[]} sheets 기존 시트
 * @param {Object<string,string>} assignments { 파일키: 대상 시트 제목 }
 * @returns {{title:string, files:string[]}[]}
 */
export function applyManualAssignments(sheets, assignments = {}) {
  const groups = (Array.isArray(sheets) ? sheets : []).map((sheet) => ({
    title: sheet.title,
    files: [...(sheet.files || [])],
  }));
  const byTitle = new Map(groups.map((group) => [group.title, group]));

  for (const [rawFile, target] of Object.entries(assignments || {})) {
    if (!target) continue;
    const fileKeyValue = String(rawFile)
      .split(/[\\/]/)
      .pop()
      .replace(/\.pdf$/i, '');
    for (const group of groups) {
      const index = group.files.indexOf(fileKeyValue);
      if (index >= 0) group.files.splice(index, 1);
    }
    if (!byTitle.has(target)) {
      const created = { title: target, files: [] };
      groups.push(created);
      byTitle.set(target, created);
    }
    const group = byTitle.get(target);
    if (!group.files.includes(fileKeyValue)) group.files.push(fileKeyValue);
  }

  return groups.filter((group) => group.files.length > 0);
}

const comma = (value) => Number(value || 0).toLocaleString('en-US');
const dotted = (iso) => String(iso || '').replace(/-/g, '.');

function mortgageHeader(group) {
  return `${group.creditor}\n금${comma(group.amountK)}천원\n채무자:${group.debtor}\n(${dotted(group.first)})`;
}

function warningBag(files) {
  const bag = new Map();
  for (const file of files) bag.set(file, []);
  return bag;
}

function addWarning(bag, file, code, message) {
  if (!bag.has(file)) bag.set(file, []);
  bag.get(file).push({ code, message });
}

function groupOfSheet(files, docsById, bag) {
  const entries = [];
  for (const file of files) {
    for (const mortgage of docsById.get(file).mortgages_valid || []) entries.push([file, mortgage]);
  }

  const parent = entries.map((_, index) => index);
  const find = (index) => {
    let current = index;
    while (parent[current] !== current) {
      parent[current] = parent[parent[current]];
      current = parent[current];
    }
    return current;
  };
  const primaryKey = ([, mortgage]) => [
    norm(mortgage.creditor),
    mortgage.amount,
    norm(mortgage.debtor_current || mortgage.debtor),
  ];
  const listKey = ([, mortgage]) =>
    mortgage.list_no
      ? [mortgage.list_no, mortgage.amount, norm(mortgage.debtor_current || mortgage.debtor)]
      : null;
  const same = (a, b) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];

  for (let i = 0; i < entries.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      const left = entries[i];
      const right = entries[j];
      const bothLists = listKey(left) && listKey(right) && same(listKey(left), listKey(right));
      if (same(primaryKey(left), primaryKey(right)) || bothLists) parent[find(i)] = find(j);
    }
  }

  const buckets = new Map();
  entries.forEach((entry, index) => {
    const root = find(index);
    if (!buckets.has(root)) buckets.set(root, []);
    buckets.get(root).push(entry);
  });

  const groups = [];
  for (const members of buckets.values()) {
    const moved = members.filter(([, mortgage]) => (mortgage.creditor_history || []).length > 0);
    const current = moved.length ? moved[moved.length - 1][1] : members[0][1];
    const names = new Set(members.map(([, mortgage]) => norm(mortgage.creditor)));
    const notes = [...new Set(members.flatMap(([, mortgage]) => mortgage.notes || []))].sort();
    const first = members.map(([, mortgage]) => mortgage.settle).filter(Boolean).sort()[0];
    const group = {
      creditor: current.creditor,
      creditor_id: current.creditor_id,
      amount: current.amount,
      debtor: current.debtor_current || current.debtor,
      first,
      files: members.map(([file, mortgage]) => [file, mortgage.no]),
      notes,
      list_no: current.list_no == null ? null : current.list_no,
    };
    const partial = members.find(([, mortgage]) => mortgage.partial_transfer);
    if (partial) group.partial = partial[1].partial_transfer;

    const settles = new Set(members.map(([, mortgage]) => mortgage.settle).filter(Boolean));
    if (settles.size > 1) {
      for (const file of new Set(members.map(([name]) => name))) {
        addWarning(bag, file, 'W10', `근저당 설정일 상이(추가설정): ${first}`);
      }
    }

    if (moved.length || names.size > 1) {
      for (const file of new Set(members.map(([name]) => name))) {
        addWarning(bag, file, 'W22', `근저당 전부 이전 반영/표기 통일: 현재 채권자 ${current.creditor}`);
      }
    }
    for (const [file, mortgage] of members) {
      if ((mortgage.notes || []).some((note) => note.startsWith('최고액변경'))) {
        addWarning(bag, file, 'W16', `최고액 변경 반영(부기 ${mortgage.no})`);
      }
      if (mortgage.partial_transfer) {
        addWarning(bag, file, 'W17', '일부이전 부기');
      }
    }
    groups.push(group);
  }

  groups.sort((a, b) => {
    if (a.first !== b.first) return a.first < b.first ? -1 : 1;
    if (a.creditor !== b.creditor) return norm(a.creditor) < norm(b.creditor) ? -1 : 1;
    return 0;
  });
  groups.forEach((group, index) => {
    group.idx = index;
    group.amountK = Math.floor(group.amount / 1000);
    group.header = mortgageHeader(group);
  });
  return groups;
}

function landAndBuildingRows(doc, file, groups) {
  const marks = [
    ...new Set(
      groups
        .filter((group) => group.files.some(([candidate]) => candidate === file))
        .map((group) => group.idx),
    ),
  ].sort((a, b) => a - b);

  const counts = new Map();
  for (const purpose of doc.gap_limit_purposes || []) {
    counts.set(purpose, (counts.get(purpose) || 0) + 1);
  }
  const remark = [];
  if (counts.size) {
    remark.push(
      `갑구 제한: ${[...counts.entries()].map(([purpose, count]) => `${purpose} ${count}`).join(', ')}`,
    );
  }
  for (const group of groups) {
    if (group.partial && group.files.some(([candidate]) => candidate === file)) {
      remark.push(`${group.creditor}: 일부이전(${group.partial}) 검토`);
    }
  }

  const owner = displayOwner(doc);
  const land = [];
  const building = [];
  for (const property of doc.properties || []) {
    if (property.kind === 'land') {
      land.push({
        src: file,
        address: property.address,
        category: property.category,
        area: property.area,
        marks,
        remark: remark.join('; '),
        owner,
      });
    } else if (property.kind === 'building') {
      (property.floors || []).forEach(([floor, area], index) => {
        const struct = `${property.structure}${property.structure.includes(floor) ? '' : ` ${floor}`}`;
        building.push({
          src: file,
          first: index === 0,
          address: property.address,
          struct,
          area,
          marks,
          remark: index === 0 ? remark.join('; ') : '',
          owner,
        });
      });
    } else if (property.kind === 'unit') {
      building.push({
        src: file,
        first: true,
        address: property.address,
        struct: property.structure,
        area: property.area,
        marks,
        remark: [...remark, `대지권 ${property.site_right == null ? '' : property.site_right}`].join('; '),
        owner,
      });
    }
  }
  return { land, building };
}

function gradeOf(warnings, doc) {
  const codes = new Set(warnings.map((warning) => warning.code));
  if (['E01', 'E02', 'E03', 'E04', 'E05', 'E99'].some((code) => codes.has(code))) return 'FAILED';
  if (['W03', 'W15', 'W17', 'E06', 'E08'].some((code) => codes.has(code))) return 'NEEDS_REVIEW';
  if (((doc && doc.mortgages_valid) || []).some((mortgage) => mortgage.review)) return 'NEEDS_REVIEW';
  return codes.size ? 'OK_WITH_WARNINGS' : 'OK';
}

function defaultRunDate() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * @param {object[]} extractions P4 파일 단위 추출 JSON 목록(입력 순서 유지)
 * @param {{runDate?:string, coOwnerAssign?:'set'|'debtor', warnMonths?:number}} [options]
 * @returns {{sheets:object[], report:object}}
 */
export function groupFiles(extractions, options = {}) {
  const docs = Array.isArray(extractions) ? extractions : [];
  const runDate = options.runDate || defaultRunDate();
  const warnMonths = options.warnMonths == null ? 3 : options.warnMonths;
  // TODO(확인 필요): coOwnerAssign='debtor'(공유 PDF를 근저당 채무자와 일치로 배정)는 선택 구현이다.
  // 기본 'set' 만 구현했고, 'debtor' 가 들어와도 set 규칙으로 처리한다.

  const docsById = new Map();
  const bag = warningBag([]);
  const order = [];
  const submitted = new Set();

  for (const doc of docs) {
    const file = fileKey(doc);
    if (doc.title_line) submitted.add(norm(doc.title_line));
    if (doc.status === 'FAILED' || (!Array.isArray(doc.owner_auto) && doc.code)) {
      const code = doc.code || 'E99';
      addWarning(bag, file, code, code === 'E99' ? '내부 오류' : '처리 실패');
      order.push(file);
      continue;
    }
    if (!Array.isArray(doc.owner_auto) || doc.owner_auto.length === 0) {
      // E08: 소유자 그룹핑 불가 → 독립 시트. 자동 병합하지 않는다.
      docsById.set(file, doc);
      addWarning(bag, file, 'E08', '소유자 그룹핑 불가');
      order.push(file);
      continue;
    }
    if (!docsById.has(file)) order.push(file);
    docsById.set(file, doc);
  }

  const keyd = new Map();
  for (const file of order) {
    const doc = docsById.get(file);
    if (!doc) continue;
    const key =
      doc.owner_auto.length === 0
        ? ['E08', file]
        : fileOwnerKey(doc);
    if (!keyd.has(keyId(key))) keyd.set(keyId(key), { key, files: [] });
    keyd.get(keyId(key)).files.push(file);
  }

  // P7 수동 보정이 있으면 options.groups(제목+파일 목록)를 그대로 쓴다.
  const groupPlans = Array.isArray(options.groups)
    ? options.groups
        .map((group) => ({
          key: ['MANUAL', String(group.title)],
          title: String(group.title),
          files: (group.files || []).filter((file) => docsById.has(file)),
        }))
        .filter((group) => group.files.length > 0)
    : [...keyd.values()].map(({ key, files }) => ({ key, title: null, files }));

  const sheets = [];
  for (const plan of groupPlans) {
    const { key, files } = plan;
    const groupDocs = files.map((file) => docsById.get(file));
    const groups = groupOfSheet(files, docsById, bag);

    if (groups.length > 8) {
      for (const file of files) addWarning(bag, file, 'W20', `근저당 열 과다: ${groups.length}개`);
    }

    const currentNames = new Map();
    for (const file of files) {
      for (const owner of docsById.get(file).owner_auto || []) {
        const id = keyId(ownerKey(owner));
        if (!currentNames.has(id)) currentNames.set(id, new Set());
        currentNames.get(id).add(norm(owner.current_name));
      }
    }
    for (const names of currentNames.values()) {
      if (names.size > 1) {
        for (const file of files) addWarning(bag, file, 'W11', `소유자 표기 차이: ${[...names].join(' / ')}`);
      }
    }

    const land = [];
    const building = [];
    for (const file of files) {
      const doc = docsById.get(file);
      const rows = landAndBuildingRows(doc, file, groups);
      land.push(...rows.land);
      building.push(...rows.building);

      // P4 파일 경고의 W18(비평가 지목)을 P5 리포트에도 코드/문구로 남긴다.
      if ((doc.warnings || []).includes('W18')) {
        addWarning(bag, file, 'W18', '가치평가 비대상 지목 포함');
      }

      // P8: 건축년도 코드 매칭 실패(W23)를 리포트 코드로 남긴다.
      if ((doc.warnings || []).includes('W23')) {
        addWarning(bag, file, 'W23', '주소→법정동 코드 매칭 실패');
      }

      // P9 보완: 회전 페이지·곡선 경로는 판독 확인이 필요하다.
      if ((doc.warnings || []).includes('W25')) {
        addWarning(bag, file, 'W25', '회전 페이지 포함 — 판독 확인 필요');
      }
      if ((doc.warnings || []).includes('W26')) {
        addWarning(bag, file, 'W26', '곡선 경로 포함 — 판독 확인 필요');
      }

      const producer = norm(doc.producer).toLowerCase();
      if (producer.includes('printtopdf')) addWarning(bag, file, 'W13', '생성기 Print-To-PDF');

      const viewDates = doc.view_dates || [];
      const lastView = viewDates[viewDates.length - 1];
      if (lastView && viewOlderThanMonths(lastView, runDate, warnMonths)) {
        addWarning(bag, file, 'W14', `열람일 ${lastView} 3개월 초과(실행일 ${runDate})`);
      }

      for (const [listNo, list] of Object.entries(doc.lists || {})) {
        if (!(doc.mortgages_valid || []).some((mortgage) => mortgage.list_no === listNo)) continue;
        const missing = (list.active_texts || []).filter((text) => !submitted.has(text));
        if (missing.length) {
          addWarning(
            bag,
            file,
            'W07',
            `공동담보목록 ${listNo}: 유효 ${list.active}행 중 미제출 ${missing.length}행`,
          );
        }
      }
    }

    const asof = groupDocs
      .flatMap((doc) => doc.view_dates || [])
      .sort()
      .at(-1);
    sheets.push({
      title: plan.title ?? (sheetTitle(groupDocs[0]) || files[0]),
      key,
      files,
      asof: asof || null,
      mortgages: groups,
      land,
      building,
      warnings: [],
      related: [],
    });
  }

  // 공유(단독↔공유, 공유↔공유) 관계와 W21.
  const memberIds = (key) =>
    key[0] === 'SET' ? key.slice(1).map(keyId) : [keyId(key)];
  for (let i = 0; i < sheets.length; i += 1) {
    const sheet = sheets[i];
    const related = [];
    const mine = new Set(memberIds(sheet.key));
    for (let j = 0; j < sheets.length; j += 1) {
      if (i === j) continue;
      const other = sheets[j];
      const overlap = memberIds(other.key).some((id) => mine.has(id));
      if (overlap && (sheet.key[0] === 'SET' || other.key[0] === 'SET')) related.push(other.title);
    }
    sheet.related = related;
    if (sheet.key[0] === 'SET' || related.length) {
      const message = `공유 지분 물건(면적·설정액 전체 기준)${related.length ? ` / 관련 시트: ${related.join(', ')}` : ''}`;
      for (const file of sheet.files) addWarning(bag, file, 'W21', message);
    }
  }

  for (const sheet of sheets) {
    const codes = new Set();
    for (const file of sheet.files) for (const warning of bag.get(file) || []) codes.add(warning.code);
    sheet.warnings = [...codes].sort();
  }

  const reportFiles = {};
  for (const doc of docs) {
    const file = fileKey(doc);
    const warnings = bag.get(file) || [];
    reportFiles[file] = {
      grade: gradeOf(warnings, docsById.get(file)),
      codes: [...new Set(warnings.map((warning) => warning.code))].sort(),
      messages: warnings.map((warning) => warning.message),
    };
  }

  return {
    sheets,
    report: {
      run_date: runDate,
      files: reportFiles,
      sheets: sheets.map((sheet) => ({
        title: sheet.title,
        files: sheet.files,
        related: sheet.related,
        warnings: sheet.warnings,
      })),
    },
  };
}

export { mortgageHeader };
