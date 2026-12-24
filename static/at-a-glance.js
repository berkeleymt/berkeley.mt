// At a Glance widget. Reads each .glance element's JSON config (page front
// matter `extra`) and draws the status, timeline, deadlines, and news.
// All dates in the config are BMT (Pacific) calendar dates; deadlines are
// 11:59 PM Pacific on that date. Blocks are multi-day parts of the event
// (start to end, inclusive), drawn as shaded bands. Times are displayed in Pacific.
(() => {
  const TZ = "America/Los_Angeles";
  const MS_DAY = 864e5;
  const dayNum = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / MS_DAY;
  const offFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, timeZoneName: "shortOffset" });
  const pacOffset = s => {
    const name = offFmt.formatToParts(new Date(dayNum(s) * MS_DAY + 12 * 36e5)).find(p => p.type === "timeZoneName").value;
    return Number(name.replace("GMT", "")) || 0;
  };
  const pacInstant = (date, hm = "00:00") => {
    const [h, m] = hm.split(":").map(Number);
    return new Date(Date.UTC(+date.slice(0, 4), +date.slice(5, 7) - 1, +date.slice(8, 10), h - pacOffset(date), m));
  };
  const endOf = d => new Date(pacInstant(d, "23:59").getTime() + 60e3);
  const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
  const pacDay = t => { const p = Object.fromEntries(dayFmt.formatToParts(t).map(x => [x.type, x.value])); return Date.UTC(+p.year, +p.month - 1, +p.day) / MS_DAY; };
  const utcDate = s => new Date(dayNum(s) * MS_DAY);
  const short = s => utcDate(s).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
  const longDay = s => utcDate(s).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
  const pacTime = t => t.toLocaleString("en-US", { timeZone: TZ, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
  // Minutes count to the 11:59 PM deadline; days and hours count to the midnight right after it.
  const dur = (ms, eod) => {
    if (eod && ms < 36e5) ms = Math.max(0, ms - 6e4);
    const d = Math.floor(ms / MS_DAY), h = Math.floor(ms % MS_DAY / 36e5), m = Math.floor(ms % 36e5 / 6e4);
    return d >= 2 ? `${d} days, ${h} hr` : d === 1 ? `1 day, ${h} hr` : h ? `${h} hr` : `${m} min`;
  };
  const kickTxt = ms => { const t = Math.max(0, Math.floor(ms / 1e3)); return [[Math.floor(t / 86400), "day"], [Math.floor(t % 86400 / 3600), "hr"], [String(Math.floor(t % 3600 / 60)).padStart(2, "0"), "min"], [String(t % 60).padStart(2, "0"), "sec"]].map(([n, u]) => `<span class="u"><b>${n}</b><i>${u}</i></span>`).join(""); };
  const esc = s => String(s ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const group = list => {
    const out = [];
    list.forEach(k => { const g = out.find(g => g.on === k.on && g.to === k.to); g ? (g.items.push(k.label), g.icon = g.icon || k.icon) : out.push({ on: k.on, to: k.to, icon: k.icon, items: [k.label] }); });
    return out.sort((p, q) => p.on.localeCompare(q.on));
  };
  const part = (s, o) => utcDate(s).toLocaleDateString("en-US", { timeZone: "UTC", ...o });
  const range = (s, e) => part(s, { month: "short" }) === part(e, { month: "short" })
    ? `${part(s, { weekday: "short" })}–${part(e, { weekday: "short" })}, ${part(s, { month: "short" })} ${+s.slice(8)}–${+e.slice(8)}`
    : `${longDay(s)} – ${longDay(e)}`;
  const when = g => g.to ? range(g.on, g.to) : longDay(g.on);
  const cdHtml = (lines, done) => lines.map((l, i) => `<span class="cd${done || i ? " k" : ""}">${esc(l)}</span>`).join("");
  const dlList = (gs, evDay) => gs.map(g => `<div><div class="d"><i class="${g.icon ? `bi bi-${esc(g.icon)}` : g.to ? "blk" : g.on === evDay ? "ev" : ""}"></i>${when(g)}</div><ul>${g.items.map(i => `<li>${esc(i)}</li>`).join("")}</ul></div>`).join("");

  function render(el, ev, now, force) {
    const mode = el.dataset.mode;
    const phases = ev.phases || [], deadlines = ev.deadlines || [], blocks = ev.blocks || [];
    const dated = deadlines.concat(blocks.map(k => ({ on: k.start, to: k.end, label: k.name })));
    const over = k => now >= endOf(k.to || k.on);
    const first = phases[0], last = phases[phases.length - 1];
    if (emailPreview && mode === "preview") now = new Date(pacInstant(first.start).getTime() - MS_DAY);
    const a = dayNum(first.start), b = dayNum(ev.event_day) + 1, span = b - a;
    const x = d => (d - a) / span * 100;
    const slot = pacDay(now), inRange = slot >= a && slot < b;
    const opens = pacInstant(first.start, (ev.opens || "").slice(11) || "00:00");
    const startAt = pacInstant(ev.event_day, ev.event_starts || "00:00");
    const cur = phases.find(p => now >= (p === first ? opens : pacInstant(p.start)) && now < endOf(p.end));
    const multi = phases.length > 1;
    const kickAt = ev.kickoff && pacInstant(ev.event_day, ev.kickoff);
    const kick = kickAt && now < kickAt ? `<span class="kick" data-at="${kickAt.getTime()}">${kickTxt(kickAt - now)}</span>` : "";
    const wl = cur && cur.waitlist_from && now >= pacInstant(cur.waitlist_from);
    const stat = (k, v) => `<div><span class="k">${k}</span><span class="v">${v}</span></div>`;
    const evDays = dayNum(ev.event_day) - slot;
    const evSoon = evDays === 1 ? `${ev.event_label} is tomorrow!` : evDays === 0 ? `${ev.event_label} is today!` : "";
    let st, nowTxt = "";
    if (now < opens) { st = stat("Registration", "Opens " + pacTime(opens)); nowTxt = `Opens in ${dur(opens - now)}`; }
    else if (cur) {
      st = (multi ? stat("Now open", esc(cur.short || cur.name)) : stat("Registration", "Open")) +
        (wl ? stat("Seats", `<a href="${esc(ev.event_page)}#waitlist">Waitlist only</a>`) : stat("Price", `${esc(cur.price)} per student`)) +
        stat(multi ? `${esc(cur.short || cur.name)} ends` : "Closes", pacTime(new Date(endOf(cur.end) - 60e3)));
      nowTxt = `${dur(endOf(cur.end) - now, 1)} left${multi ? ` in ${cur.short || cur.name}` : ""}`;
    } else if (now < startAt) {
      st = stat("Registration", "Closed") + blocks.filter(k => now < endOf(k.end)).map(k => stat(esc(k.name), range(k.start, k.end))).join("") +
        stat(esc(ev.event_label), longDay(ev.event_day)); nowTxt = evSoon || `${dur(startAt - now)} to go`; }
    else if (now < endOf(ev.event_day)) st = stat(esc(ev.event_label), "Today!");
    else st = stat(esc(ev.event_title), "Has ended. Thanks for competing!") +
      (ev.results ? `<a class="btn reg" href="${esc(ev.results)}">${esc(ev.results_label || "Results Available")}</a>` : stat("Results", "Results Not Available"));

    const up = group(dated.filter(k => !over(k)));
    const pageUrl = new URL(mode === "page" ? location.pathname : el.dataset.href, location.origin).href;
    const state = now < opens ? `Registration opens ${pacTime(opens)}.`
      : cur ? `${cur.name} is open, ${wl ? "waitlist only" : `${cur.price} per student`}, ${nowTxt}.`
      : now < startAt ? `Registration is closed. ${ev.event_label}: ${longDay(ev.event_day)}.`
      : now < endOf(ev.event_day) ? `${ev.event_label} is today!` : "The event has ended.";
    const next = up[0] && up[0].on !== ev.event_day ? ` ${up[0].to ? "Next up" : "Next key date"}, ${when(up[0])}: ${up[0].items.join("; ")}.` : "";
    el.dataset.shareTitle = `${ev.event_title} At a Glance`;
    el.dataset.shareText = `${ev.event_title}: ${state}${next}`;
    el.dataset.shareUrl = pageUrl;
    // Lines under "Today · date" in the Today popup; events with blocks count down to the block, then the event.
    const blk = blocks.find(k => now < endOf(k.end));
    const blkIn = k => { const n = dayNum(k.start) - slot; return n <= 1 ? `${k.name} is tomorrow!` : `${k.name} in ${n} days`; };
    let todayLines = [nowTxt || `${ev.event_label} is today!`];
    if (blocks.length && cur && !multi)
      todayLines = [`${dur(endOf(cur.end) - now, 1)} til registration close`].concat(blk && now < pacInstant(blk.start) ? [blkIn(blk)] : []);
    else if (blocks.length && !cur && now >= opens && now < startAt)
      todayLines = [blk ? (now >= pacInstant(blk.start) ? `${blk.name}!` : blkIn(blk)) : evSoon || `${ev.event_label} in ${dur(startAt - now)}`];
    const regDone = now >= endOf(last.end);
    const todayDate = longDay(new Date(slot * MS_DAY).toISOString().slice(0, 10));
    const key = `${slot}|${st}|${el.clientWidth}`;
    if (!force && el.dataset.key === key) {
      el.querySelectorAll(".kick").forEach(k => { if (k.dataset.at - now <= 0) k.remove(); else k.innerHTML = kickTxt(k.dataset.at - now); });
      const td = el.querySelector(".today");
      if (td) {
        td.dataset.lines = JSON.stringify(todayLines);
        const tip = el.querySelector(".tip");
        if (td.classList.contains("on")) {
          tip.querySelectorAll(".cd").forEach(s => s.remove());
          tip.insertAdjacentHTML("beforeend", cdHtml(todayLines, regDone));
        }
      }
      return;
    }
    el.dataset.key = key;

    let h = `<div class="w${mode === "page" || mode === "slim" ? " " + mode : ""}">`;
    if (mode === "slim") h += `<a class="slimhd" href="${esc(el.dataset.href)}"><span class="hd"><span class="eyebrow"><i class="bi bi-calendar-event"></i>At a Glance</span><span class="w-title">${esc(ev.event_title)}</span>${kick}<i class="bi bi-chevron-right"></i></span></a>`;
    else if (mode !== "page") h += `<div class="hd"><div class="eyebrow">At a Glance</div><div class="w-title">${esc(ev.event_title)}</div>${kick}<div class="w-date">${esc(ev.date_text)}</div></div>`;
    const items = (ev.news || []).filter(c => now >= pacInstant(c.show_from) && (!c.hide_after || now < endOf(c.hide_after)))
      .sort((p, q) => q.show_from.localeCompare(p.show_from));
    if (mode !== "slim" && !(emailPreview && mode === "preview"))
      h += `<div class="st">${st}<button type="button" class="btn share">Share</button></div>`;
    if (mode === "preview" && items.length) h += `<div class="chips"><span>What's new:</span>${items.slice(0, 2).map(c => `<a class="btn" href="${esc(c.href)}">${esc(c.title)}</a>`).join("")}</div>`;
    h += `<div class="tl">`;
    const lastEnd = x(dayNum(last.end) + 1), tl = x(dayNum(ev.event_day));
    phases.forEach((p, i) => {
      const l = x(dayNum(p.start)), w = x(dayNum(p.end) + 1) - l;
      h += `<div class="band${i % 2 ? " alt" : ""}" style="left:${l}%;width:${w}%"></div>`;
      if (i) h += `<div class="div" style="left:${l}%"></div>`;
    });
    h += `<div class="band closed" style="left:${lastEnd}%;width:${tl - lastEnd}%"></div><div class="div${blocks.some(k => x(dayNum(k.start)) === lastEnd) ? " low" : ""}" style="left:${lastEnd}%"></div>`;
    for (let d = a; d < b - 1; d++) if (new Date(d * MS_DAY).getUTCDay() === 6)
      h += `<div class="wk" style="left:${x(d)}%;width:${2 / span * 100}%"></div>`;
    blocks.forEach(k => {
      const l = x(dayNum(k.start)), w = x(dayNum(k.end) + 1) - l;
      h += `<div class="band blk${over({ on: k.end }) ? " past" : ""}" style="left:${l}%;width:${w}%"></div>`;
    });
    h += `<div class="nowrow"><span class="tlab">${esc(ev.event_label)}</span></div><div class="labs">`;
    // The home page (slim) labels only the current period.
    const labs = phases.filter(p => mode !== "slim" || p === cur).map(p => {
      const l = x(dayNum(p.start)), r = x(dayNum(p.end) + 1);
      return [(l + r) / 2, `<span class="lab${p === cur ? " cur" : ""}" style="left:${(l + r) / 2}%" data-short="${esc(p.short || "")}">${esc(p.short || p.name)}</span>`];
    });
    if (mode !== "slim" || (regDone && now < startAt)) labs.push([(lastEnd + tl) / 2, `<span class="lab muted" style="left:${(lastEnd + tl) / 2}%">Closed</span>`]);
    blocks.forEach(k => {
      const l = x(dayNum(k.start)), r = x(dayNum(k.end) + 1), on = now >= pacInstant(k.start) && now < endOf(k.end);
      labs.push([(l + r) / 2 - .001, `<span class="lab blk${on ? " cur" : over({ on: k.end }) ? " past" : ""}" style="left:${(l + r) / 2}%">${esc(k.name)}</span>`]);
    });
    h += labs.sort((p, q) => p[0] - q[0]).map(p => p[1]).join("") + `</div><div class="bar">`;
    if (slot > a) {
      const fw = slot >= b ? 100 : evDays === 0 ? tl : x(slot + .5);
      h += `<div class="fill" style="width:${fw}%"></div>`;
      if (regDone && fw > lastEnd) h += `<div class="fill done" style="left:${lastEnd}%;width:${fw - lastEnd}%"></div>`;
    }
    h += `</div><div class="ticks">`;
    group(deadlines).forEach(g =>
      h += `<button type="button" class="dia${g.icon ? " ico" : ""}${g.on === ev.event_day ? " ev" : ""}${now >= endOf(g.on) ? " past" : ""}" style="left:${g.on === ev.event_day ? tl : x(dayNum(g.on) + (deadlines.some(k => k.on === g.on && k.time !== "") ? 1 : .5))}%" aria-label="${esc(longDay(g.on) + ": " + g.items.join(", "))}" data-day="${esc(longDay(g.on))}" data-items="${esc(JSON.stringify(g.items))}">${g.icon ? `<i class="bi bi-${esc(g.icon)}"></i>` : ""}</button>`);
    h += `</div><div class="tip" hidden></div><div class="tline" style="left:${tl}%"></div>`;
    if (inRange) h += `<button type="button" class="today${evDays === 0 ? " ev" : ""}" style="left:${evDays === 0 ? tl : x(slot + .5)}%" aria-label="Today, ${esc(todayDate)}: ${esc(todayLines.join(", "))}" data-day="Today" data-date="${esc(todayDate)}" data-lines="${esc(JSON.stringify(todayLines))}"${regDone ? ' data-done="1"' : ""}></button>`;
    h += `<div class="axis">`;
    let n = 0;
    for (let d = a; d < b; d++) {
      const s = new Date(d * MS_DAY).toISOString().slice(0, 10);
      if (s === ev.event_day) h += `<span class="tday" style="left:${x(d)}%">${short(s)}</span>`;
      else if (new Date(d * MS_DAY).getUTCDay() === 6) h += `<span class="${n++ % 2 ? "odd" : ""}" style="left:${x(d + .5)}%">${short(s)}</span>`;
    }
    h += `</div></div>`;

    if (mode === "slim") {
      el.innerHTML = h + `</div>`;
      fit(el);
      return;
    }
    if (mode !== "page") {
      el.innerHTML = h + `<a class="btn more" href="${esc(el.dataset.href)}">See all dates and updates →</a></div>`;
      fit(el);
      return;
    }
    if (up.length) h += `<div class="sub">Upcoming key dates</div><div class="dl">${dlList(up, ev.event_day)}</div>`;
    if (ev.calendar) {
      const ics = new URL(ev.calendar, location.origin).href, webcal = ics.replace(/^https?:/, "webcal:");
      h += `<div class="cal"><span>Add these dates to your calendar:</span><a class="btn" href="${esc(webcal)}">Apple / Outlook</a><a class="btn" href="https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}" target="_blank" rel="noopener">Google Calendar</a><a class="btn" href="${esc(ics)}" download>Download .ics</a></div>`;
    }
    // The full page can order rows by "Until" (`news_sort`), with the newest row pinned on top; `items` stays newest-first for the preview.
    let rows = items;
    if (ev.news_sort === "until" && items.length) {
      rows = [...items].sort((p, q) => (p.hide_after || "9999").localeCompare(q.hide_after || "9999") || q.show_from.localeCompare(p.show_from));
      const top = rows.reduce((m, c) => c.show_from > m.show_from ? c : m);
      rows = [top, ...rows.filter(c => c !== top)];
    }
    if (rows.length) {
      h += `<div class="news"><div class="sub">What's new<a class="btn" href="/news/">All news →</a></div><div class="rows">`;
      rows.forEach(c => h += `<a class="btn row" href="${esc(c.href)}"><span class="txt"><b>${esc(c.title)}</b> <span>— ${esc(c.blurb)}</span></span>${c.hide_after && c.show_until !== false ? `<span class="when">Until ${short(c.hide_after)}</span>` : ""}<span class="go">→</span></a>`);
      h += `</div></div>`;
    }
    const past = group(dated.filter(over)).reverse();
    if (past.length) h += `<div class="news pastdl"><div class="sub">Past key dates</div><div class="dl">${dlList(past, ev.event_day)}</div></div>`;
    el.innerHTML = h + `</div>`;
    fit(el);
  }

  // Snap lines to pixels, place the event label, and shorten or hide labels that collide.
  function fit(el) {
    const tlEl = el.querySelector(".tl"), t = tlEl.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    // Snap lines to device pixels; a deadline diamond sits on the centre of its 1px divider.
    const snap = p => Math.round(p / 100 * tlEl.clientWidth * dpr) / dpr;
    el.querySelectorAll(".div, .tline, .today, .dia").forEach(d => {
      d.dataset.p ||= d.style.left;
      d.style.left = snap(parseFloat(d.dataset.p)) + (d.matches(".dia:not(.ev, .today)") ? .5 : 0) + "px";
    });
    // Bands, weekends and blocks snap both edges to the same pixels, so they start exactly on the divider at midnight.
    el.querySelectorAll(".band, .wk").forEach(d => {
      d.dataset.p ||= d.style.left; d.dataset.w ||= d.style.width;
      const l = snap(parseFloat(d.dataset.p)), r = snap(parseFloat(d.dataset.p) + parseFloat(d.dataset.w));
      d.style.left = l + "px"; d.style.width = r - l + "px";
    });
    const box = s => s.getBoundingClientRect();
    const labs = [...el.querySelectorAll(".labs .lab")];
    const clash = (p, q) => box(p).right > box(q).left - 4;
    labs.forEach(s => { s.style.display = ""; s.style.marginLeft = ""; });
    // A block's label may be wider than its band; slide it inside the timeline instead of hiding it.
    labs.filter(s => s.classList.contains("blk")).forEach(s => {
      const o = Math.max(box(s).right - t.right, 0) || Math.min(box(s).left - t.left, 0);
      if (o) s.style.marginLeft = -o + "px";
    });
    labs.forEach((s, i) => {
      const nx = labs[i + 1], pv = labs[i - 1];
      if (((nx && clash(s, nx)) || (pv && clash(pv, s)) || box(s).left < t.left || box(s).right > t.right) && s.dataset.short) s.textContent = s.dataset.short;
    });
    labs.forEach((s, i) => {
      const pv = labs.slice(0, i).filter(q => q.style.display !== "none").pop();
      if ((pv && clash(pv, s)) || box(s).right > t.right + 1 || box(s).left < t.left - 1) s.style.display = "none";
    });
    // News buttons stay on one line: drop later ones that don't fit; the first shortens with an ellipsis.
    const ch = el.querySelector(".chips");
    if (ch) {
      const [a0, ...rest] = ch.querySelectorAll("a");
      rest.forEach(a => { a.style.display = ""; });
      rest.reverse().forEach(a => { if (a0.scrollWidth > a0.clientWidth + 1 || box(a).right > box(ch).right + 1) a.style.display = "none"; });
    }
    // The event label sits above its line, right-aligned with the event date on the axis.
    const tlab = el.querySelector(".tlab"), td = el.querySelector(".axis .tday");
    if (tlab && td) tlab.style.left = box(td).right - t.left - tlab.offsetWidth + "px";
    if (td) {
      const l = box(td).left;
      el.querySelectorAll(".axis span:not(.tday)").forEach(s => { if (box(s).right > l - 6) s.style.visibility = "hidden"; });
    }
    // Cut the Today line where it passes a label's text (labels have 4px side padding).
    const tdy = el.querySelector(".today");
    if (tdy) {
      const r = box(tdy);
      const hits = [...labs, tlab].filter(s => s && s.style.display !== "none").map(box)
        .filter(b => b.left + 4 < r.right && b.right - 4 > r.left).sort((p, q) => p.top - q.top);
      tdy.style.background = hits.length ? `linear-gradient(${hits.map(b => `var(--tc) 0 ${b.top - r.top - 1}px, transparent 0 ${b.bottom - r.top + 1}px`).join(", ")}, var(--tc) 0)` : "";
    }
  }

  // `?glance-date=YYYY-MM-DD&glance-time=HH:MM` (Pacific) previews another day.
  const q = new URLSearchParams(location.search);
  const emailPreview = q.has("glance-email");
  const fixed = q.get("glance-date") ? pacInstant(q.get("glance-date"), q.get("glance-time") || "12:00") : null;
  const widgets = [...document.querySelectorAll(".glance[data-mode]")].map(el => ({ el, ev: JSON.parse(el.querySelector("script").textContent) }));
  const draw = force => {
    const now = fixed || new Date();
    widgets.forEach(w => {
      render(w.el, w.ev, now, force);
      const td = w.el.querySelector(".today");
      if (td && w.el.dataset.auto && !td.classList.contains("on")) showTip(td, false, true);
    });
  };

  const tipFor = dia => dia.closest(".tl").querySelector(".tip");
  // The Today popup opens on load (`auto`) and stays until another date is hovered.
  const showTip = (dia, pin, auto) => {
    const tip = tipFor(dia), tl = dia.closest(".tl");
    tip.innerHTML = `<button type="button" class="x" aria-label="Close">×</button>` + ("lines" in dia.dataset
      ? `<b class="td"><span class="tw">${esc(dia.dataset.day)}</span> · <span class="dt">${esc(dia.dataset.date)}</span></b>${cdHtml(JSON.parse(dia.dataset.lines), dia.dataset.done)}`
      : `<b>${esc(dia.dataset.day)}</b><ul>${JSON.parse(dia.dataset.items).map(i => `<li>${esc(i)}</li>`).join("")}</ul>`);
    tip.hidden = false;
    tip.dataset.pin = pin ? "1" : "";
    tip.dataset.auto = auto ? "1" : "";
    if (!auto && !dia.classList.contains("today")) dia.closest(".glance").dataset.auto = "";
    tip.style.left = "0";
    const c = dia.offsetLeft, w = Math.ceil(tip.getBoundingClientRect().width);
    tip.style.left = Math.max(0, Math.min(tl.clientWidth - w, c - w / 2)) + "px";
    tl.querySelectorAll(".dia.on, .today.on").forEach(d => d.classList.remove("on"));
    dia.classList.add("on");
  };
  const hideTips = all => document.querySelectorAll(".glance .tip:not([hidden])").forEach(tip => {
    if (!all && (tip.dataset.pin || tip.dataset.auto)) return;
    tip.hidden = true;
    tip.dataset.pin = tip.dataset.auto = "";
    if (all) tip.closest(".glance").dataset.auto = "";
    tip.closest(".tl").querySelectorAll(".dia.on, .today.on").forEach(d => d.classList.remove("on"));
  });
  document.addEventListener("click", e => {
    if (e.target.closest(".glance .tip")) { if (e.target.closest(".x")) hideTips(true); return; }
    const dia = e.target.closest(".glance .dia, .glance .today");
    if (dia && !(dia.classList.contains("on") && tipFor(dia).dataset.pin)) { hideTips(true); showTip(dia, true); }
    else hideTips(true);
    const sh = e.target.closest(".glance .share");
    if (!sh) return;
    const g = sh.closest(".glance"), { shareTitle: title, shareText: text, shareUrl: url } = g.dataset;
    const done = msg => { sh.textContent = msg; setTimeout(() => { sh.textContent = "Share"; }, 2000); };
    if (navigator.share) navigator.share({ title, text, url }).catch(() => {});
    else navigator.clipboard.writeText(`${text} ${url}`).then(() => done("Copied!"), () => done("Couldn't copy"));
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape") hideTips(true); });
  // Hover popups close after a short delay so the pointer can cross the gap into them.
  let hideTimer;
  document.addEventListener("mouseover", e => {
    const dia = e.target.closest(".glance .dia, .glance .today");
    if (dia || e.target.closest(".glance .tip")) clearTimeout(hideTimer);
    const tip = dia && tipFor(dia);
    if (dia && !tip.dataset.pin && !(tip.dataset.auto && dia.classList.contains("on"))) showTip(dia, false);
  });
  document.addEventListener("mouseout", e => {
    if (!e.target.closest(".glance .dia, .glance .today, .glance .tip") || e.relatedTarget?.closest?.(".glance .dia, .glance .today, .glance .tip")) return;
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => hideTips(false), 300);
  });
  widgets.forEach(w => {
    if (!(emailPreview && w.el.dataset.mode === "preview") && w.el.dataset.mode !== "slim") w.el.dataset.auto = "1";
  });
  draw(true);
  // Web fonts can widen an open popup after it was placed; place it again once they load.
  document.fonts?.ready.then(() => document.querySelectorAll(".glance .dia.on, .glance .today.on").forEach(d => {
    const tip = tipFor(d);
    showTip(d, tip.dataset.pin, tip.dataset.auto);
  }));
  window.addEventListener("resize", () => draw(false));
  if (!fixed) setInterval(() => draw(false), 60000);
  if (!fixed) setInterval(() => document.querySelectorAll(".glance .kick").forEach(k => { const ms = k.dataset.at - Date.now(); if (ms <= 0) k.remove(); else k.innerHTML = kickTxt(ms); }), 1000);
})();
