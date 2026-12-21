/* 标签管理 + 新增统计口径测试（jsdom）
 * 覆盖：标签云 / 标签筛选 / 清空筛选 / 批量重命名 / 批量删除（含确认框与取消路径）/
 *       统计口径（月份、评分分桶、类型组合不原地改数据、标签去重与稳定排序）/
 *       新面板使用的图标都真实存在（不是空 <svg>）。
 *
 * 防回归点：
 *  1. resetLibraryFilter 必须连 personalTag 一起清掉，否则「清空筛选」后列表仍被旧标签过滤；
 *  2. 统计函数不能修改 a.genres 的顺序（sort 会原地改数组）；
 *  3. 重命名到已存在的同名标签不产生重复标签；取消确认不改任何数据；
 *  4. 标签云点选后应写入 libState.personalTag 并关闭弹窗。
 */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const html = fs.readFileSync(path.join(__dirname, "..", "anime-rewind.html"), "utf8");
let pass = 0, fail = 0;
const fails = [];
function check(name, cond, extra){
  if(cond){ pass++; console.log("PASS " + name); }
  else { fail++; fails.push(name); console.log("FAIL " + name + (extra != null ? "   → " + extra : "")); }
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const dom = new JSDOM(html, { runScripts:"dangerously", url:"https://local.test/", pretendToBeVisual:true });
  const win = dom.window, doc = win.document;
  await sleep(1000);
  const ev = win.eval.bind(win);
  const J = o => JSON.stringify(o);

  /* ---------- 1. 静态结构 ---------- */
  check("产物内含标签管理弹窗主体（openTagManager 可调用）", typeof ev("typeof openTagManager") === "string" && ev("typeof openTagManager") === "function");
  ["tag", "calendar", "help"].forEach(name => {
    const svg = ev(`ic("${name}",16)`);
    check(`图标 ${name} 有真实图形（ICONS 有定义）`, /<svg[^>]*>.+<\/svg>/.test(svg) && /<(path|circle|rect)/.test(svg), svg);
  });
  check("新面板用到的图标名都存在（tag/calendar/help/star/grid/edit）",
    ["tag","calendar","help","star","grid","edit"].every(n => /<(path|circle|rect)/.test(ev(`ic("${n}",16)`))));

  /* 隔离持久化：不写 localStorage / IndexedDB */
  await ev(`(() => { Repo.mode = "test"; Repo.put = async () => true; Repo.del = async () => true; Repo.persistLS = () => {}; Repo._mem = { anime:[], quotes:[], statuses:[], series:[], assets:{} }; })()`);

  /* ---------- 2. 统计口径 ---------- */
  await ev(`state.anime = [
    { id:"a1", titleCn:"A", personalTags:["热血"," 热血 ","经典"], genres:["奇幻","热血","冒险"], myRating:9.5, reviews:[{id:"r1",date:"2024-03-05",round:1}] },
    { id:"a2", titleCn:"B", personalTags:["经典","治愈"], genres:["冒险","热血"], myRating:7, reviews:[{id:"r2",date:"2025-01-02",round:1}] },
    { id:"a3", titleCn:"C", personalTags:["经典"], genres:["热血"], myRating:10, reviews:[{id:"r3",date:"2025-01-20",round:1}] }
  ];`);
  check("allPersonalTags 去重 + trim + 按频次 + 同频按名稳定排序",
    J(ev("allPersonalTags()")) === J([["经典",3],["热血",2],["治愈",1]]));
  check("allMonths 按月计数并排序", J(ev("allMonths()")) === J([["2024-03",1],["2025-01",2]]));
  check("ratingDistribution 9.5→9-10, 10→9-10, 7→7-8",
    J(ev("ratingDistribution().filter(i=>i[1])")) === J([["7-8",1],["9-10",2]]),
    J(ev("ratingDistribution().filter(i=>i[1])")));
  check("genreCombinations 计数正确", J(ev("genreCombinations()")) === J([["冒险 + 热血",2],["冒险 + 奇幻",1],["奇幻 + 热血",1]]));
  check("genreCombinations 不修改作品 genres 的原始顺序", J(ev("state.anime[0].genres")) === J(["奇幻","热血","冒险"]));
  check("空库时三个图表 builder 返回 null", ev(`(() => { const s=state.anime; state.anime=[]; const r=['month','rating','genreCombo'].map(k=>chartBuilders[k]()); state.anime=s; return r.every(x=>x===null); })()`) === true);
  check("有数据时三个图表 builder 返回 option", ev("['month','rating','genreCombo'].map(k=>chartBuilders[k]()).every(o=>o&&o.series&&o.series[0].data.length>0)") === true);

  /* ---------- 3. 片库：标签筛选 + 清空 ---------- */
  await ev(`libState.personalTag = ""; go("library");`);
  await sleep(250);
  const opts = ev(`JSON.stringify(Array.from(document.querySelectorAll("#lib-tag option")).map(o=>o.value))`);
  check("片库筛选条有标签下拉且选项来自 allPersonalTags", opts === J(["","经典","热血","治愈"]), opts);
  await ev(`(() => { const s=document.querySelector("#lib-tag"); s.value="治愈"; s.dispatchEvent(new Event("change",{bubbles:true})); })()`);
  await sleep(250);
  check("选择标签 → libState.personalTag 写入", ev("libState.personalTag") === "治愈");
  check("筛到「治愈」后列表只剩 1 部", ev("filterAnime(state.anime).length") === 1);
  await ev("resetLibraryFilter(); rerender();");
  await sleep(200);
  check("resetLibraryFilter 清掉 personalTag（列表回到全部 3 部）",
    ev("libState.personalTag") === "" && ev("filterAnime(state.anime).length") === 3 && ev(`document.querySelector("#lib-tag").value`) === "");

  /* ---------- 4. 标签管理弹窗 ---------- */
  await ev(`openTagManager();`);
  await sleep(80);
  check("弹窗标题为「标签管理」，标签云 3 项",
    doc.querySelector("#modal-title").textContent === "标签管理" && doc.querySelectorAll("#modal-body .tag-cloud-item").length === 3);

  /* 取消路径：不点确认就不改数据 */
  await ev(`(() => { document.querySelector("#tag-from").value="经典"; document.querySelector("#tag-to").value="神作"; document.querySelector("[data-act='tag-rename']").click(); })()`);
  await sleep(80);
  check("重命名先弹确认框（标题 + 影响 3 部作品）",
    /批量重命名标签/.test(doc.querySelector("#modal-title").textContent) && /影响 3 部作品/.test(doc.querySelector("#modal-body").textContent));
  await ev(`document.querySelector("#cd-no").click();`);
  await sleep(120);
  check("取消重命名：数据不变", J(ev("state.anime.map(a=>a.personalTags)")) === J([["热血"," 热血 ","经典"],["经典","治愈"],["经典"]]));

  /* 确认重命名 经典 → 神作 */
  await ev(`openTagManager();`); await sleep(60);
  await ev(`(() => { document.querySelector("#tag-from").value="经典"; document.querySelector("#tag-to").value="神作"; document.querySelector("[data-act='tag-rename']").click(); })()`);
  await sleep(60);
  await ev(`document.querySelector("#cd-yes").click();`);
  await sleep(300);
  check("重命名后 3 部作品标签变为 神作，旧标签消失",
    J(ev("state.anime.map(a=>a.personalTags)")) === J([["热血"," 热血 ","神作"],["神作","治愈"],["神作"]]), J(ev("state.anime.map(a=>a.personalTags)")));

  /* 重命名到一个已存在的标签不产生重复 */
  await ev(`state.anime[0].personalTags = ["经典","神作"];`);
  await ev(`openTagManager();`); await sleep(60);
  await ev(`(() => { document.querySelector("#tag-from").value="经典"; document.querySelector("#tag-to").value="神作"; document.querySelector("[data-act='tag-rename']").click(); })()`);
  await sleep(60);
  await ev(`document.querySelector("#cd-yes").click();`);
  await sleep(300);
  check("重命名到已有同名标签：不产生重复", J(ev("state.anime[0].personalTags")) === J(["神作"]), J(ev("state.anime[0].personalTags")));

  /* 筛选器停在旧标签上时，改名跟着走 */
  await ev(`libState.personalTag = "神作"; openTagManager();`); await sleep(60);
  await ev(`(() => { document.querySelector("#tag-from").value="神作"; document.querySelector("#tag-to").value="神作X"; document.querySelector("[data-act='tag-rename']").click(); })()`);
  await sleep(60);
  await ev(`document.querySelector("#cd-yes").click();`);
  await sleep(300);
  check("改名时筛选器正停在旧标签 → 自动跟到新标签", ev("libState.personalTag") === "神作X");

  /* 批量删除 神作X（含确认取消） */
  await ev(`openTagManager();`); await sleep(60);
  await ev(`(() => { document.querySelector("#tag-from").value="神作X"; document.querySelector("[data-act='tag-remove']").click(); })()`);
  await sleep(60);
  check("批量删除先弹确认框", /批量删除标签/.test(doc.querySelector("#modal-title").textContent));
  await ev(`document.querySelector("#cd-yes").click();`);
  await sleep(300);
  check("删除后所有作品不再含 神作X，筛选器已清空",
    ev("state.anime.every(a=>!a.personalTags.includes('神作X'))") && ev("libState.personalTag") === "");

  /* 标签云点击 → 筛选 + 关弹窗 */
  await ev(`openTagManager();`); await sleep(60);
  await ev(`document.querySelector("#modal-body .tag-cloud-item").click();`);
  await sleep(200);
  check("点标签云 → libState.personalTag 写入对应标签并关闭弹窗",
    ev("libState.personalTag") !== "" && !doc.querySelector("#modal-root").classList.contains("open"));

  /* 空标签库：不崩，给提示 */
  await ev(`state.anime=[]; openTagManager();`); await sleep(80);
  check("空标签库：仍能打开弹窗并提示去编辑作品",
    !!doc.querySelector("#modal-root.open") && /还没有添加任何标签/.test(doc.querySelector("#modal-body").textContent) && !doc.querySelector("#tag-from"));

  console.log("");
  console.log(`标签管理与统计口径测试：pass=${pass} fail=${fail}`);
  if (fail) { console.log("失败项：" + fails.join(" / ")); process.exit(1); }
  process.exit(0);
})().catch(e => { console.error("FATAL", e); process.exit(2); });
