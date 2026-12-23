const TwinD20 = (() => {
    "use strict";
    const modes = ["劣", "平", "优"];
    const scales = { 人: 1, S: 2, M: 3, L: 4, XL: 6, XXL: 8 };
    const events = ["旧线索显露", "带条件的交易", "第三方介入", "路线或环境变化", "补给压力", "既有威胁逼近"];
    const labels = ["大成", "达成", "差一点", "受阻", "重挫"];
    const clockSteps = [[3, 0], [2, 0], [1, 1], [0, 1], [0, 2]];
    const ensure = (value, message) => {
        if (!value) throw new Error(message);
    };
    const signed = value => value >= 0 ? `+${value}` : String(value);
    const percent = ratio => `${Number((100 * ratio).toFixed(2))}%`;
    const number = (text, min, max, label) => {
        const value = Number(text);
        ensure(/^[+-]?\d+$/.test(text) && value >= min && value <= max, `${label}须为 ${min}～${max} 的整数，收到「${text}」。`);
        return value;
    };
    const name = text => {
        ensure(/^[\p{L}\p{N}·_.\-]{1,24}$/u.test(text), `请使用不带空格或标点的简短代称：${text}`);
        return text;
    };
    function pair(text, clock) {
        const parts = text.split("/");
        ensure(parts.length === 2, `「${text}」应写成 当前值/上限。`);
        const max = number(parts[1], clock ? 2 : 1, clock ? 12 : 9999, "上限");
        return [number(parts[0], 0, clock ? max - 1 : max, "当前值"), max];
    }
    function stats(fields) {
        const [attribute, level, training, situation, mode] = fields;
        const match = /^([力敏体智感魅])(\d+)$/.exec(attribute);
        ensure(match, `属性须写成「敏7」这样的单个字段，收到「${attribute}」。`);
        const modifier = Math.max(-4, Math.min(5, number(match[2], 0, 13, "有效属性") - 5));
        const rank = number(level, 1, 99, "等级");
        ensure(["生", "熟"].includes(training), "训练栏只写「生」或「熟」。");
        ensure(modes.includes(mode), "骰态只写「优」「平」「劣」。");
        const trained = training === "熟" ? Math.min(5, 2 + Math.floor((rank - 1) / 5)) : 0;
        const other = number(situation, -2, 2, "情境净修正");
        return { modifier, bonus: modifier + trained + other, mode };
    }
    function parse(raw) {
        ensure(typeof raw === "string" && raw.length <= 100000, "请只粘贴本次待骰单。");
        const text = raw.normalize("NFKC").replace(/[\u200b-\u200d\ufeff]/g, "");
        const begin = /【待骰\s*#?(\d{1,7})】/g;
        const match = [...text.matchAll(begin)];
        ensure(match.length === 1 && (text.match(/【待骰/g) || []).length === 1 && (text.match(/【封盘】/g) || []).length === 1, "需要且只接受一张完整的【待骰 1】…【封盘】。");
        const id = number(match[0][1], 1, 9999999, "票号");
        const start = match[0].index + match[0][0].length;
        const end = text.indexOf("【封盘】");
        ensure(end > start && end - start < 4096, "封盘标记顺序不对或内容过长。");
        const lines = text.slice(start, end).split(/\r?\n/).map(line => line.trim().replace(/\s+/g, " ")).filter(Boolean);
        ensure(lines.length > 0 && lines.length <= 32, "待骰单须有 1～32 行。");
        const ticket = { id, key: lines.join("\n"), units: new Map(), actions: [], costs: new Map() };
        for (const line of lines) {
            const [kind, ...args] = line.split(" ");
            const expect = size => ensure(args.length === size, `「${line}」应有 ${size} 个参数，实际 ${args.length} 个。请检查空格。`);
            if (kind === "约") {
                ensure(!ticket.stakes, "只可有一行约定。");
                const stakes = args.join(" ").split("|").map(side => side.trim());
                ensure(stakes.length === 3 && stakes.every(side => side && side.length <= 80 && !/[【】{}<>]/.test(side)), "约定须为三段短句，用 | 分隔。");
                ticket.stakes = stakes;
            } else if (kind === "耗") {
                expect(4);
                const owner = name(args[0]);
                ensure(!ticket.costs.has(owner), `${owner} 每单只能有一行消耗。`);
                const now = number(args[2], 1, 99999999, "资源现值");
                ticket.costs.set(owner, { item: name(args[1]), now, used: number(args[3], 1, now, "消耗量") });
            } else if (["检", "钟", "事"].includes(kind)) {
                ensure(!ticket.kind, "检、钟、事、战斗不可混单。");
                ticket.kind = kind;
                expect(kind === "事" ? 2 : kind === "检" ? 7 : 9);
                ticket.subject = name(args[0]);
                if (kind === "事") {
                    ticket.risk = number(args[1], 1, 3, "风险档");
                } else {
                    ticket.stat = stats(args.slice(1, 6));
                    ticket.dc = number(args[6], 5, 26, "DC");
                    if (kind === "钟") {
                        ticket.progress = pair(args[7], true);
                        ticket.danger = pair(args[8], true);
                    }
                }
            } else if (Object.hasOwn(scales, kind)) {
                ensure(!ticket.kind || ticket.kind === "战", "不同类别不可混单。");
                ticket.kind = "战";
                expect(4);
                const actor = name(args[0]);
                ensure(!ticket.units.has(actor), `${actor} 重复登记。`);
                const [hp, max] = pair(args[1], false);
                ticket.units.set(actor, { kind, hp, max, ac: number(args[2], 5, 26, "AC"), shield: number(args[3], 0, 999, "护盾") });
            } else if (["攻", "术", "疗"].includes(kind)) {
                ensure(ticket.kind === "战", "请把参战单位写在行动前。");
                expect(kind === "攻" ? 8 : kind === "术" ? 9 : 3);
                const [actor, target] = args;
                const source = ticket.units.get(actor);
                const victim = ticket.units.get(target);
                ensure(source && victim, `请先登记双方：${actor}、${target}。`);
                ensure((source.kind === "人") === (victim.kind === "人"), "人和舰不能直接互扣生命，请另开登舰或破坏目标钟。");
                ensure(kind === "疗" || actor !== target, "攻击与术式不能以自身为目标。");
                ensure(!ticket.actions.some(move => move.actor === actor), `${actor} 一轮只能有一个主动作。`);
                const sides = number(args.at(-1), 0, 12, "骰面");
                ensure([4, 6, 8, 10, 12].includes(sides) || (kind === "术" && sides === 0), "骰面限 4、6、8、10、12；束缚术可写 0。");
                const move = { kind, actor, target, sides };
                if (kind !== "疗") move.stat = stats(args.slice(2, 7));
                if (kind === "术") move.dc = number(args[7], 5, 26, "豁免DC");
                ticket.actions.push(move);
            } else {
                throw new Error(`无法识别「${line}」，不要用列表符或代码围栏包住单内各行。`);
            }
        }
        ensure(ticket.kind, "缺少判定行。");
        if (ticket.kind === "战") {
            ensure(!ticket.stakes && ticket.actions.length > 0, "战斗单只写单位、动作及消耗，至少一个动作。");
            for (const move of ticket.actions) {
                ensure(move.kind === "攻" || ticket.costs.has(move.actor), `术或疗的执行者 ${move.actor} 必须有「耗」行。`);
            }
            for (const actor of ticket.costs.keys()) ensure(ticket.actions.some(move => move.actor === actor), `${actor} 没有对应动作。`);
        } else if (ticket.kind === "事") {
            ensure(!ticket.stakes && !ticket.costs.size, "事件单只写一行「事」。");
        } else {
            ensure(ticket.stakes && ticket.costs.size <= 1, "检或钟必须有一行「约」，至多一行「耗」。");
        }
        return ticket;
    }
    function die(sides) {
        const range = 2 ** 32;
        const limit = range - range % sides;
        const sample = new Uint32Array(1);
        do { globalThis.crypto.getRandomValues(sample); } while (sample[0] >= limit);
        return sample[0] % sides + 1;
    }
    function chance(stat, dc, attack = false) {
        const minimum = Math.max(attack ? 2 : 1, Math.min(attack ? 20 : 21, dc - stat.bonus));
        const normal = (21 - minimum) / 20;
        return stat.mode === "优" ? 1 - (1 - normal) ** 2 : stat.mode === "劣" ? normal ** 2 : normal;
    }
    function roll(stat, dc, draw) {
        const dice = [draw(20)];
        if (stat.mode !== "平") dice.push(draw(20));
        const kept = stat.mode === "劣" ? Math.min(...dice) : Math.max(...dice);
        const total = kept + stat.bonus;
        return { kept, margin: total - dc, log: `${stat.mode}d20[${dice.join(",")}] ${kept}${signed(stat.bonus)}=${total} 对 ${dc}` };
    }
    const penalty = unit => unit.kind === "人" ? 0 : unit.hp * 5 <= unit.max ? 2 : unit.hp * 2 <= unit.max ? 1 : 0;
    function targetTest(move, source, target) {
        const save = move.kind === "术";
        const stat = { ...move.stat, bonus: move.stat.bonus - penalty(save ? target : source) };
        return { stat, dc: save ? move.dc : target.ac };
    }
    function preview(ticket) {
        const parts = [`#${ticket.id}`];
        if (ticket.kind === "事") {
            parts.push(`${ticket.subject} · 事件触发 ${percent(ticket.risk / 6)}`);
        } else if (ticket.kind === "战") {
            parts.push("轮初预估 · 依序执行");
            for (const move of ticket.actions) {
                const line = `${move.actor} → ${move.target}`;
                if (move.kind === "疗") {
                    parts.push(`${line} 回复 (d${move.sides}+3)×${scales[ticket.units.get(move.actor).kind]}`);
                } else {
                    const { stat, dc } = targetTest(move, ticket.units.get(move.actor), ticket.units.get(move.target));
                    const attack = move.kind === "攻";
                    parts.push(`${line} ${attack ? "命中" : "目标豁免"} ${percent(chance(stat, dc, attack))}（${stat.mode} ${signed(stat.bonus)} 对 ${dc}）`);
                }
            }
        } else {
            const { stat, dc } = ticket;
            const full = chance(stat, dc);
            const near = chance(stat, dc - 3) - full;
            parts.push(`${ticket.subject} · ${stat.mode} ${signed(stat.bonus)} 对 ${dc}`);
            parts.push(`达标 ${percent(full)}（含大成 ${percent(chance(stat, dc + 6))}）`);
            parts.push(`${ticket.kind === "钟" ? "双推进" : "可交易"} ${percent(near)} · 未达 ${percent(1 - full - near)}`);
            parts.push(ticket.stakes.join(" / "));
        }
        for (const [owner, cost] of ticket.costs) parts.push(`${owner} ${cost.item} ${cost.now}→${cost.now - cost.used}（执行才扣）`);
        return parts.join("\n");
    }
    function spend(lines, owner, cost) {
        if (cost) lines.push(`${owner} ${cost.item} ${cost.now}→${cost.now - cost.used}`);
    }
    function resolveCheck(ticket, draw, lines) {
        const test = roll(ticket.stat, ticket.dc, draw);
        const gap = test.margin;
        const tier = gap >= 6 ? 0 : gap >= 0 ? 1 : gap >= -3 ? 2 : gap >= -7 ? 3 : 4;
        const [win, price, loss] = ticket.stakes;
        lines.push(`${ticket.subject} ${test.log}，差${signed(gap)} · ${labels[tier]}`);
        for (const [owner, cost] of ticket.costs) spend(lines, owner, cost);
        if (ticket.kind === "检") {
            if (tier === 2) lines.push(`停下等玩家选：接受「${price}」换「${win}」；否则「${loss}」。禁止重掷。`);
            else lines.push(`${tier < 2 ? win : loss}${tier === 0 ? "；同场下次相关检定占优" : tier === 4 ? "；同场下次相关检定受劣" : ""}`);
        } else {
            const [progress, goal] = ticket.progress;
            const [danger, limit] = ticket.danger;
            const [gain, exposure] = clockSteps[tier];
            const after = Math.min(goal, progress + gain);
            const risk = Math.min(limit, danger + exposure);
            lines.push(`进度 ${progress}→${after}/${goal}；危险 ${danger}→${risk}/${limit}`);
            if (after === goal) lines.push(`目标兑现：${win}`);
            if (risk === limit) lines.push(`危险兑现：${loss}`);
            if (after !== goal && risk !== limit) lines.push(`继续，当前阻力：${price}。本步确实改变局势，不重复同一动作。`);
        }
    }
    function resolveBattle(ticket, draw, lines) {
        const units = new Map([...ticket.units].map(([actor, unit]) => [actor, { ...unit }]));
        for (const move of ticket.actions) {
            const { actor, target, kind, sides } = move;
            const source = units.get(actor);
            const victim = units.get(target);
            const scale = scales[source.kind];
            const prefix = `${actor}→${target}`;
            if (!source.hp || (!victim.hp && kind !== "疗") || (kind === "疗" && (victim.hp === victim.max || (!victim.hp && victim.kind !== "人")))) {
                lines.push(`${prefix} 行动失效，不扣费、不改靶。`);
                continue;
            }
            spend(lines, actor, ticket.costs.get(actor));
            if (kind === "疗") {
                const amount = draw(sides);
                const healed = Math.min((amount + 3) * scale, victim.max - victim.hp);
                victim.hp += healed;
                lines.push(`${prefix} 疗(d${sides}[${amount}]+3)×${scale}，实际回复${healed}。`);
                continue;
            }
            const { stat, dc } = targetTest(move, source, victim);
            const test = roll(stat, dc, draw);
            const attack = kind === "攻";
            const critical = attack && test.kept === 20;
            const resisted = !attack && test.margin >= 0;
            const detail = `${prefix} ${attack ? "攻" : "守方豁免"} ${test.log}`;
            if (attack && !critical && (test.kept === 1 || test.margin < 0)) {
                lines.push(`${detail}，未命中。`);
                continue;
            }
            if (!sides) {
                lines.push(`${detail}，${resisted ? "抵抗" : "缚足至下轮末，不能移动，仍可行动"}。`);
                continue;
            }
            const dice = [draw(sides)];
            if (critical || !attack) dice.push(draw(sides));
            const modifier = attack ? stat.modifier : 0;
            const total = Math.max(1, dice.reduce((sum, value) => sum + value, modifier)) * scale;
            const damage = resisted ? Math.floor(total / 2) : total;
            const absorbed = Math.min(victim.shield, damage);
            const lost = Math.min(victim.hp, damage - absorbed);
            victim.shield -= absorbed;
            victim.hp -= lost;
            const result = attack ? critical ? "重击" : "命中" : resisted ? "豁免减半" : "豁免失败";
            lines.push(`${detail}，${result} (d${sides}[${dice.join(",")}]${signed(modifier)})×${scale} 结算${damage}，盾−${absorbed}，${victim.kind === "人" ? "HP" : "船体"}−${lost}${!victim.hp ? "，失能" : ""}。`);
        }
        for (const [actor, unit] of units) {
            const health = Math.max(unit.hp ? 1 : 0, Math.round(unit.hp / unit.max * 100));
            lines.push(`${actor} ${unit.hp}/${unit.max} 盾${unit.shield} ${unit.kind === "人" ? `健康${health}` : `损伤${100 - health}%`}${unit.hp ? "" : " 失能"}`);
        }
    }
    function resolve(ticket, draw = die) {
        const lines = [`【裁定 ${ticket.id}】`, ticket.key, "——实掷——"];
        if (ticket.kind === "战") resolveBattle(ticket, draw, lines);
        else if (ticket.kind === "事") {
            const face = draw(6);
            lines.push(`${ticket.subject} d6[${face}] ≤ ${ticket.risk}？${face <= ticket.risk ? "是" : "否，照常经过，不补事件"}`);
            if (face <= ticket.risk) {
                const event = draw(6);
                lines.push(`类型 d6[${event}] ${events[event - 1]}；仅引入一个有因果的局面，未判定应对。`);
            }
        } else resolveCheck(ticket, draw, lines);
        lines.push("【裁定完】");
        return lines.join("\n");
    }
    function ledger(scope, ticket, commit = false) {
        ensure(scope.trim(), "请指定团名。不同存档请用不同团名。");
        const key = `twin-d20:1:${scope}:${ticket.id}`;
        const saved = globalThis.localStorage.getItem(key);
        if (saved !== null) {
            const record = JSON.parse(saved);
            ensure(record.key === ticket.key, `#${ticket.id} 在本团已有不同的封盘记录。请核对当前团名和上次票号，不要覆盖已掷结果。`);
            return record.receipt;
        }
        if (!commit) return null;
        const receipt = resolve(ticket);
        globalThis.localStorage.setItem(key, JSON.stringify({ key: ticket.key, receipt }));
        return receipt;
    }
    return { parse, preview, ledger, resolve, chance, die };
})();

(() => {
    "use strict";
    const controllerKey = "__twinD20Controller";
    globalThis[controllerKey]?.dispose?.();
    const widgetId = "twin-d20-judge";
    const settingsId = "twin-d20-settings-drawer";
    const menuId = "twin-d20-menu-entry";
    const styleId = "twin-d20-style";
    const settingKey = "twin-d20:enabled";
    const version = "1.1.0";
    const context = () => globalThis.SillyTavern.getContext();
    const errorText = error => error?.message || String(error);
    let enabled = true;
    let settingError = "";
    let popupError = "";
    let testMessage = "";
    let actionMessage = "";
    let snapshot = { state: "正在检测…" };
    let settingsView;
    let menuView;
    let timer;
    let disposed = false;
    let eventSource;
    let popupOpen = false;
    let fallbackDialog;
    let ownedMenuContainer;
    const subscriptions = [];

    try {
        enabled = globalThis.localStorage.getItem(settingKey) !== "0";
    } catch (error) {
        settingError = `无法读取启用状态：${errorText(error)}`;
    }

    function element(tag, className, text) {
        const result = document.createElement(tag);
        if (className) result.className = className;
        if (text !== undefined) result.textContent = text;
        return result;
    }

    function setText(target, text) {
        if (target.textContent !== text) target.textContent = text;
    }

    function inspect() {
        try {
            const ctx = context();
            const chatId = ctx.getCurrentChatId?.() || ctx.chatId;
            if (!chatId) return { state: "未开聊天" };
            const generating = Boolean(ctx.streamingProcessor || (typeof ctx.isGenerating === "function" && ctx.isGenerating()));
            const message = ctx.chat?.at(-1);
            if (!message || message.is_user || message.is_system || typeof message.mes !== "string" || !message.mes.includes("【待骰")) {
                return { state: generating ? "生成中 · 等待 GM 待骰单" : "等待 GM 待骰单" };
            }
            const owner = ctx.groupId || ctx.characters?.[ctx.characterId]?.avatar || ctx.characterId;
            const active = { text: message.mes, scope: `酒馆:${owner}:${chatId}`, index: ctx.chat.length - 1 };
            const id = /【待骰\s*#?(\d{1,7})】/.exec(message.mes.normalize("NFKC"))?.[1];
            try {
                const ticket = TwinD20.parse(active.text);
                const receipt = TwinD20.ledger(active.scope, ticket);
                const state = generating ? `生成中 · #${ticket.id}` : receipt ? `已裁定 · #${ticket.id}` : `待裁定 · #${ticket.id}`;
                return { active, ticket, receipt, generating, state, preview: TwinD20.preview(ticket) };
            } catch (error) {
                return { active, generating, state: `${generating ? "生成中" : "待骰单错误"}${id ? ` · #${id}` : ""}`, error: errorText(error) };
            }
        } catch (error) {
            return { state: "检测失败", error: errorText(error) };
        }
    }

    function sameMessage(first, second) {
        const left = first?.active;
        const right = second?.active;
        if (!left || !right) return !left && !right;
        return left.scope === right.scope && left.index === right.index && left.text === right.text;
    }

    function makeView() {
        const panel = element("div", "twin-d20-panel");
        const heading = element("div", "twin-d20-heading");
        const versionText = element("div", "twin-d20-version", `版本 ${version}`);
        const label = element("label", "twin-d20-enable");
        const checkbox = element("input");
        checkbox.type = "checkbox";
        label.append(checkbox, element("span", "", "启用本地裁判"));
        heading.append(label, versionText);
        const state = element("div", "twin-d20-state");
        state.setAttribute("role", "status");
        state.setAttribute("aria-live", "polite");
        const details = element("div", "twin-d20-details");
        const feedback = element("div", "twin-d20-feedback");
        const preview = element("div", "twin-d20-preview");
        const hint = element("div", "twin-d20-hint");
        const actions = element("div", "twin-d20-actions");
        const test = element("button", "menu_button", "试掷 D20");
        const recheck = element("button", "menu_button", "重新检测");
        const testResult = element("div", "twin-d20-test-result");
        test.type = recheck.type = "button";
        actions.append(test, recheck);
        panel.append(heading, state, details, preview, hint, feedback, actions, testResult);
        checkbox.addEventListener("change", () => {
            try {
                globalThis.localStorage.setItem(settingKey, checkbox.checked ? "1" : "0");
                enabled = checkbox.checked;
                settingError = "";
                actionMessage = "";
            } catch (error) {
                settingError = `无法保存启用状态：${errorText(error)}`;
            }
            render();
        });
        test.addEventListener("click", () => {
            try {
                testMessage = `试掷 D20：${TwinD20.die(20)}（仅测试，不计入账本）`;
            } catch (error) {
                testMessage = `试掷失败：${errorText(error)}`;
            }
            renderViews();
        });
        recheck.addEventListener("click", () => {
            actionMessage = "";
            render();
        });
        return { panel, checkbox, state, details, feedback, preview, hint, testResult };
    }

    function ensureStyle() {
        if (document.getElementById(styleId)) return;
        const style = element("style");
        style.id = styleId;
        style.textContent = `
            .twin-d20-panel { box-sizing: border-box; min-width: 0; max-width: 100%; padding: .8em; border: 1px solid #515765; border-radius: .6em; background: #252830; color: #f1f2f4; overflow-wrap: anywhere; }
            .twin-d20-panel .twin-d20-heading { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: .5em; margin-bottom: .7em; }
            .twin-d20-panel .twin-d20-enable { display: inline-flex; align-items: center; gap: .4em; margin: 0; white-space: nowrap; color: inherit; }
            .twin-d20-panel .twin-d20-enable input { flex: none; width: auto; height: auto; margin: 0; accent-color: #d4bb80; }
            .twin-d20-panel .twin-d20-version { margin-left: auto; color: #c2c5ce; font-size: .9em; white-space: nowrap; }
            .twin-d20-panel .twin-d20-state { display: flex; align-items: center; gap: .55em; padding: .55em .7em; border-radius: .4em; background: #363a45; font-weight: bold; }
            .twin-d20-panel .twin-d20-state::before { content: ''; flex: none; width: .6em; height: .6em; border-radius: 50%; background: #9aa3b5; }
            .twin-d20-panel .twin-d20-state[data-kind='ready']::before { background: #ebc875; }
            .twin-d20-panel .twin-d20-state[data-kind='done']::before { background: #84d4a5; }
            .twin-d20-panel .twin-d20-state[data-kind='error']::before { background: #ff9187; }
            .twin-d20-panel .twin-d20-details, .twin-d20-panel .twin-d20-preview, .twin-d20-panel .twin-d20-feedback, .twin-d20-panel .twin-d20-test-result { white-space: pre-wrap; margin-top: .65em; }
            .twin-d20-panel .twin-d20-details { color: #ffb3aa; }
            .twin-d20-panel .twin-d20-hint, .twin-d20-panel .twin-d20-test-result { color: #c7ccd6; font-size: .92em; }
            .twin-d20-panel .twin-d20-hint { margin-top: .5em; }
            .twin-d20-panel .twin-d20-details:empty, .twin-d20-panel .twin-d20-preview:empty, .twin-d20-panel .twin-d20-hint:empty, .twin-d20-panel .twin-d20-feedback:empty, .twin-d20-panel .twin-d20-test-result:empty { display: none; }
            .twin-d20-panel .twin-d20-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .5em; margin-top: .8em; }
            .twin-d20-panel .twin-d20-actions .menu_button { width: 100%; margin: 0; padding: .5em .3em; background: #454b59; border: 1px solid #717a8c; color: #fff; white-space: nowrap; }
            .twin-d20-panel .twin-d20-actions .menu_button:hover { background: #555e6f; }
            .twin-d20-dialog { box-sizing: border-box; width: min(32rem, calc(100vw - 2rem)); max-height: calc(100vh - 2rem); overflow: auto; border: 1px solid #717a8c; border-radius: .7em; background: #252830; color: #f1f2f4; }
            .twin-d20-dialog::backdrop { background: #000a; }
            .twin-d20-dialog > .menu_button { display: block; margin: .8em 0 0 auto; padding: .5em 1.2em; background: #454b59; border: 1px solid #717a8c; color: #fff; }
            #${widgetId} .twin-d20-message-button[hidden] { display: none !important; }
        `;
        (document.head || document.documentElement).append(style);
    }

    function ensureSettings() {
        const container = document.getElementById("extensions_settings");
        if (!container || container.contains(document.getElementById(settingsId))) return;
        const drawer = element("div", "inline-drawer");
        drawer.id = settingsId;
        const header = element("div", "inline-drawer-toggle inline-drawer-header");
        const title = element("b", "", "双界 D20 · 本地裁判");
        const icon = element("div", "inline-drawer-icon fa-solid fa-circle-chevron-down down");
        header.append(title, icon);
        const content = element("div", "inline-drawer-content");
        settingsView = makeView();
        content.append(settingsView.panel);
        drawer.append(header, content);
        container.append(drawer);
    }

    function ensureMenu() {
        const menu = document.getElementById("extensionsMenu");
        if (!menu) return;
        let container = menu.querySelector("#twin-d20-wand-container");
        if (!container) {
            container = element("div", "extension_container");
            container.id = "twin-d20-wand-container";
            ownedMenuContainer = container;
            menu.append(container);
        }
        const existing = document.getElementById(menuId);
        if (existing && container.contains(existing)) return;
        existing?.remove();
        const entry = element("div", "list-group-item flex-container flexGap5 interactable");
        entry.id = menuId;
        entry.setAttribute("role", "button");
        entry.tabIndex = 0;
        const icon = element("i", "fa-solid fa-dice-d20");
        icon.setAttribute("aria-hidden", "true");
        entry.append(icon, element("span", "", "双界 D20 · 本地裁判"));
        entry.addEventListener("click", openPopup);
        entry.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                entry.click();
            }
        });
        container.append(entry);
    }

    function releasePopup(view) {
        if (menuView === view) {
            menuView = undefined;
            popupOpen = false;
        }
    }

    function openFallback(view) {
        const dialog = element("dialog", "twin-d20-dialog");
        const close = element("button", "menu_button", "关闭");
        close.type = "button";
        close.addEventListener("click", () => dialog.close());
        dialog.append(view.panel, close);
        dialog.addEventListener("close", () => {
            dialog.remove();
            fallbackDialog = undefined;
            releasePopup(view);
        });
        try {
            document.body.append(dialog);
            if (typeof dialog.showModal !== "function") throw new Error("浏览器不支持对话框");
            fallbackDialog = dialog;
            renderViews();
            dialog.showModal();
        } catch (error) {
            dialog.remove();
            fallbackDialog = undefined;
            releasePopup(view);
            popupError = `无法打开弹窗：${errorText(error)}；请在扩展设置中查看。`;
            renderViews();
            const drawer = document.getElementById(settingsId);
            const content = drawer?.querySelector(".inline-drawer-content");
            if (content && globalThis.getComputedStyle(content).display === "none") drawer.querySelector(".inline-drawer-toggle")?.click();
            drawer?.scrollIntoView?.({ block: "center" });
        }
    }

    function openPopup() {
        if (popupOpen) return;
        render();
        popupError = "";
        popupOpen = true;
        const view = makeView();
        view.panel.id = "twin-d20-popup-panel";
        menuView = view;
        renderViews();
        try {
            const ctx = context();
            if (typeof ctx.callGenericPopup === "function") {
                Promise.resolve(ctx.callGenericPopup(view.panel, ctx.POPUP_TYPE?.TEXT ?? 1, "", { okButton: "关闭", leftAlign: true })).then(
                    () => releasePopup(view),
                    error => {
                        if (disposed) return;
                        popupError = `酒馆弹窗失败：${errorText(error)}`;
                        openFallback(view);
                    },
                );
                return;
            }
        } catch (error) {
            popupError = `酒馆弹窗失败：${errorText(error)}`;
        }
        openFallback(view);
    }

    function renderViews() {
        for (const view of [settingsView, menuView]) {
            if (!view) continue;
            view.checkbox.checked = enabled;
            setText(view.state, enabled ? snapshot.state : "已暂停");
            view.state.dataset.kind = !enabled ? "paused" : snapshot.error ? "error" : snapshot.receipt ? "done" : snapshot.ticket ? "ready" : "waiting";
            setText(view.details, [settingError, popupError, snapshot.error].filter(Boolean).join("\n"));
            setText(view.preview, snapshot.preview ? snapshot.preview.split("\n").slice(1).join("\n") : "");
            setText(view.hint, snapshot.ticket && enabled ? "请在最新 GM 消息下方操作正式待骰单。" : "");
            setText(view.feedback, actionMessage);
            setText(view.testResult, testMessage);
        }
    }

    function adjudicate() {
        try {
            const now = inspect();
            if (!enabled || !sameMessage(snapshot, now) || !now.ticket || now.error) {
                actionMessage = "待骰单或插件状态已变化，请重新核对。";
                render();
                return;
            }
            const field = document.querySelector("#send_textarea");
            if (!field || field.disabled || field.readOnly || field.value.trim() || now.generating) {
                actionMessage = "请等待生成结束并清空输入框，不会覆盖草稿。";
                renderViews();
                renderMessage();
                return;
            }
            field.value = TwinD20.ledger(now.active.scope, now.ticket, true);
            field.dispatchEvent(new Event("input", { bubbles: true }));
            field.focus();
            actionMessage = "已填入，请核对后手动发送。";
            render();
        } catch (error) {
            actionMessage = errorText(error);
            renderViews();
            renderMessage();
        }
    }

    function renderMessage() {
        let box = document.getElementById(widgetId);
        const active = snapshot.active;
        const block = active && enabled ? document.querySelector(`#chat .mes[mesid="${active.index}"] .mes_block`) : null;
        if (!block) {
            box?.remove();
            return;
        }
        if (box && (box.parentElement !== block || !box.querySelector(".twin-d20-message-info"))) {
            box.remove();
            box = null;
        }
        if (!box) {
            box = element("div");
            box.id = widgetId;
            box.style.cssText = "margin:10px 0;padding:10px 14px;border:1px solid #caae7688;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere;font-size:.93em;line-height:1.6";
            const info = element("div", "twin-d20-message-info");
            const button = element("button", "menu_button twin-d20-message-button");
            button.type = "button";
            button.style.cssText = "width:auto;margin:8px 0 0;padding:7px 12px";
            button.addEventListener("click", adjudicate);
            box.append(info, button, element("div", "twin-d20-message-status"));
            block.append(box);
        }
        const info = box.querySelector(".twin-d20-message-info");
        const button = box.querySelector(".twin-d20-message-button");
        const status = box.querySelector(".twin-d20-message-status");
        setText(info, snapshot.error ? `双界 D20 · 未掷骰：${snapshot.error}` : `双界 D20  ·  ${snapshot.preview}`);
        button.hidden = !snapshot.ticket;
        button.disabled = Boolean(snapshot.generating);
        setText(button, snapshot.generating ? "请等待生成结束" : snapshot.receipt ? "取回原裁定" : "封盘掷骰并填入输入框");
        setText(status, actionMessage);
    }

    function subscribe(ctx) {
        if (!ctx?.eventSource?.on || !ctx.eventTypes || eventSource === ctx.eventSource) return;
        for (const [type, handler] of subscriptions) eventSource?.removeListener?.(type, handler);
        subscriptions.length = 0;
        eventSource = ctx.eventSource;
        for (const name of ["APP_READY", "CHAT_CHANGED", "CHARACTER_MESSAGE_RENDERED", "USER_MESSAGE_RENDERED", "MESSAGE_SWIPED", "MESSAGE_UPDATED", "MESSAGE_DELETED", "GENERATION_STARTED", "GENERATION_ENDED", "GENERATION_STOPPED"]) {
            const type = ctx.eventTypes[name];
            if (type) {
                eventSource.on(type, refresh);
                subscriptions.push([type, refresh]);
            }
        }
    }

    function render() {
        if (disposed) return;
        ensureStyle();
        ensureSettings();
        ensureMenu();
        try { subscribe(context()); } catch {}
        const next = inspect();
        if (!sameMessage(snapshot, next)) actionMessage = "";
        snapshot = next;
        renderViews();
        renderMessage();
    }

    function refresh() {
        if (!disposed && !timer) timer = setTimeout(() => { timer = null; render(); }, 150);
    }

    const observer = new MutationObserver(() => {
        const settings = document.getElementById("extensions_settings");
        const menu = document.getElementById("extensionsMenu");
        const block = enabled && snapshot.active && document.querySelector(`#chat .mes[mesid="${snapshot.active.index}"] .mes_block`);
        if ((settings && !settings.contains(document.getElementById(settingsId))) ||
            (menu && !menu.contains(document.getElementById(menuId))) ||
            (block && !block.contains(document.getElementById(widgetId)))) refresh();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    const onStorage = event => {
        if (event.key === settingKey || event.key === null) {
            try {
                enabled = globalThis.localStorage.getItem(settingKey) !== "0";
                settingError = "";
            } catch (error) {
                settingError = `无法读取启用状态：${errorText(error)}`;
            }
        }
        if (event.key === null || event.key === settingKey || event.key.startsWith("twin-d20:1:")) refresh();
    };
    globalThis.addEventListener("storage", onStorage);
    globalThis[controllerKey] = {
        dispose() {
            disposed = true;
            clearTimeout(timer);
            observer.disconnect();
            globalThis.removeEventListener("storage", onStorage);
            for (const [type, handler] of subscriptions) eventSource?.removeListener?.(type, handler);
            fallbackDialog?.remove();
            for (const id of [widgetId, settingsId, menuId, styleId]) document.getElementById(id)?.remove();
            if (ownedMenuContainer && !ownedMenuContainer.children.length) ownedMenuContainer.remove();
        },
    };
    render();
})();
