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
    function parseReceipt(raw) {
        if (typeof raw !== "string") return null;
        const text = raw.normalize("NFKC").replace(/[\u200b-\u200d\ufeff]/g, "");
        const match = /【裁定\s*#?(\d{1,7})】([\s\S]*?)【裁定完】/.exec(text);
        if (!match) return null;
        const id = Number(match[1]);
        if (!Number.isInteger(id) || id < 1 || id > 9999999) return null;
        const body = match[2].trim();
        const split = body.split(/——实掷——/);
        if (split.length < 2) return null;
        const ticketBody = split[0].trim();
        const resultLines = split.slice(1).join("——实掷——").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        let ticket = null;
        try {
            ticket = parse(`【待骰 ${id}】\n${ticketBody}\n【封盘】`);
        } catch {
            return null;
        }
        const afterText = text.slice(match.index + match[0].length).trim();
        return { id, ticket, ticketBody, resultLines, afterText, raw: match[0] };
    }
    return { parse, preview, ledger, resolve, chance, die, parseReceipt };
})();

const TwinD20Core = (() => {
    "use strict";
    const attrs = ["力", "敏", "体", "智", "感", "魅"];
    const attrFullNames = { 力: "力量", 敏: "敏捷", 体: "体质", 智: "智力", 感: "感知", 魅: "魅力" };
    const localChatPrefix = "twin-d20:2:chat:";

    const errorText = error => error?.message || String(error);
    const cloneData = value => JSON.parse(JSON.stringify(value));
    const sanitizeTokenName = (raw, fallback) => {
        const cleaned = String(raw || "").normalize("NFKC").replace(/[^\p{L}\p{N}·_.\-]/gu, "").slice(0, 20);
        return cleaned || fallback;
    };

    function defaultChatStore() {
        return {
            chatMode: "auto",
            worldMode: "auto",
            minNextId: 0,
            manualClocks: [],
            clockOverrides: {},
            combatOverride: null,
            combatClosedAtId: 0,
        };
    }

    function normalizeChatStore(raw) {
        const base = defaultChatStore();
        if (!raw || typeof raw !== "object") return base;
        return {
            chatMode: ["auto", "on", "off"].includes(raw.chatMode) ? raw.chatMode : "auto",
            worldMode: ["auto", "atalan", "space", "generic"].includes(raw.worldMode) ? raw.worldMode : "auto",
            minNextId: Number.isInteger(raw.minNextId) && raw.minNextId >= 0 ? raw.minNextId : 0,
            manualClocks: Array.isArray(raw.manualClocks) ? raw.manualClocks.filter(item => item && item.subject) : [],
            clockOverrides: raw.clockOverrides && typeof raw.clockOverrides === "object" ? raw.clockOverrides : {},
            combatOverride: raw.combatOverride && typeof raw.combatOverride === "object" ? raw.combatOverride : null,
            combatClosedAtId: Number.isInteger(raw.combatClosedAtId) && raw.combatClosedAtId >= 0 ? raw.combatClosedAtId : 0,
        };
    }

    function readChatStore(ctx, scope) {
        const meta = ctx?.chatMetadata?.twin_d20;
        if (meta && typeof meta === "object") return normalizeChatStore(meta);
        if (scope) {
            try {
                const local = globalThis.localStorage.getItem(localChatPrefix + scope);
                if (local) return normalizeChatStore(JSON.parse(local));
            } catch {}
        }
        return defaultChatStore();
    }

    function currentScope(ctx) {
        const chatId = ctx?.getCurrentChatId?.() || ctx?.chatId;
        if (!chatId) return "";
        const owner = ctx.groupId || ctx.characters?.[ctx.characterId]?.avatar || ctx.characterId || "unknown";
        return `酒馆:${owner}:${chatId}`;
    }

    function collectActiveCharacters(ctx) {
        const list = [];
        if (ctx?.groupId && Array.isArray(ctx.groups) && Array.isArray(ctx.characters)) {
            const group = ctx.groups.find(item => item.id == ctx.groupId);
            const members = Array.isArray(group?.members) ? group.members : [];
            for (const member of members) {
                const found = ctx.characters.find(character => character?.avatar === member);
                if (found) list.push(found);
            }
        } else if (ctx?.characters && ctx.characterId !== undefined && ctx.characters[ctx.characterId]) {
            list.push(ctx.characters[ctx.characterId]);
        }
        return list;
    }

    function extractCharacterEntries(character) {
        const book = character?.data?.character_book || character?.character_book;
        if (!book?.entries) return [];
        return Array.isArray(book.entries) ? book.entries : Object.values(book.entries);
    }

    function detectActivation(ctx, chat, store, enabled) {
        const chars = collectActiveCharacters(ctx);
        let hasRulebook = /双界\s*D20/i.test(String(ctx?.chatMetadata?.world_info || ""));
        for (const character of chars) {
            const headerText = [
                character?.name,
                character?.data?.name,
                character?.data?.extensions?.world,
                character?.data?.character_book?.name,
            ].filter(Boolean).join("\n");
            if (/双界\s*D20/i.test(headerText)) hasRulebook = true;
            for (const entry of extractCharacterEntries(character)) {
                if (entry?.enabled === false || entry?.disable === true) continue;
                if (/双界\s*D20|唯一随机裁判协议/.test(`${entry?.comment || ""}\n${entry?.content || ""}`)) {
                    hasRulebook = true;
                    break;
                }
            }
            if (hasRulebook) break;
        }
        const hasChatMarker = chat.some(msg => typeof msg?.mes === "string" && (msg.mes.includes("【待骰") || msg.mes.includes("【裁定")));
        const autoActive = hasRulebook || hasChatMarker;
        let active = false;
        let reason = "";
        if (!enabled) {
            reason = "全局裁判已暂停";
        } else if (store.chatMode === "off") {
            reason = "本聊已关闭主动模式（零注入）";
        } else if (store.chatMode === "on") {
            active = true;
            reason = hasRulebook ? "手动强制开启 · 已含双界世界书" : "手动强制开启 · 已附协议速查";
        } else if (autoActive) {
            active = true;
            reason = hasRulebook ? "自动激活 · 检测到双界世界书" : "自动激活 · 聊天含待骰/裁定记录";
        } else {
            reason = "未激活 · 普通聊天零注入";
        }
        return { active, autoActive, hasRulebook, reason };
    }

    function detectWorldMode(ctx, chat, store) {
        const parts = [String(ctx?.chatMetadata?.world_info || "")];
        for (const character of collectActiveCharacters(ctx)) {
            parts.push(
                character?.name || "",
                character?.data?.name || "",
                character?.data?.extensions?.world || "",
                character?.data?.character_book?.name || "",
            );
        }
        for (const msg of chat.slice(-10)) {
            if (typeof msg?.mes === "string") parts.push(msg.mes.slice(-1500));
        }
        const combined = parts.join("\n");
        let detected = "generic";
        if (/太空战争|冰泉夜航|飞船名称|飞船型号|\[状态\]|星际｜公元3576/.test(combined)) detected = "space";
        else if (/阿塔兰|<panel_info>|元素脉流/.test(combined)) detected = "atalan";
        return { detected, resolved: store.worldMode === "auto" ? detected : store.worldMode };
    }

    function parsePanelStats(chat) {
        for (let idx = chat.length - 1; idx >= 0; idx -= 1) {
            const msg = chat[idx];
            if (!msg || msg.is_user || msg.is_system || typeof msg.mes !== "string") continue;
            if (!/<panel_info>|\[状态\]|力量[：:]|敏捷[：:]/.test(msg.mes)) continue;
            const plain = msg.mes.normalize("NFKC").replace(/<[^>]+>/g, " ").replace(/[\u200b-\u200d\ufeff]/g, "");
            const stats = {};
            for (const key of attrs) {
                const match = new RegExp(`(?:${attrFullNames[key]}\\s*[：:]\\s*|(?:^|[\\s·|、，,：:])\\s*${key}\\s*[：:]?\\s*)(\\d{1,2})(?=\\b|[^\\d])`, "m").exec(plain);
                if (match) {
                    const val = Number(match[1]);
                    if (val >= 0 && val <= 13) stats[key] = val;
                }
            }
            const levelMatch = /(?:当前等级|等级)\s*[：:]\s*(\d{1,2})/.exec(plain);
            const hpMatch = /(?:HP|生命|血量)\s*[：:]?\s*(\d{1,4})\s*\/\s*(\d{1,4})/i.exec(plain);
            const acMatch = /\bAC\s*[：:]?\s*(\d{1,2})/i.exec(plain);
            const timeMatch = /(?:当前时间(?:\/空间状况)?|时间)\s*[：:]\s*([^\n|]{2,48})/.exec(plain);
            const locMatch = /(?:当前所处位置(?:\/环境)?|位置|地点)\s*[：:]\s*([^\n|]{2,48})/.exec(plain);
            if (Object.keys(stats).length || levelMatch || hpMatch || timeMatch || locMatch) {
                return {
                    attrs: stats,
                    level: levelMatch ? Number(levelMatch[1]) : 1,
                    hp: hpMatch ? `${hpMatch[1]}/${hpMatch[2]}` : "",
                    ac: acMatch ? Number(acMatch[1]) : null,
                    time: timeMatch ? timeMatch[1].trim() : "",
                    location: locMatch ? locMatch[1].trim() : "",
                };
            }
        }
        return { attrs: {}, level: 1, hp: "", ac: null, time: "", location: "" };
    }

    function maxLedgerIdForScope(scope) {
        if (!scope) return 0;
        const prefix = `twin-d20:1:${scope}:`;
        let highest = 0;
        try {
            for (let idx = 0; idx < globalThis.localStorage.length; idx += 1) {
                const key = globalThis.localStorage.key(idx);
                if (!key || !key.startsWith(prefix)) continue;
                const suffix = key.slice(prefix.length);
                if (/^\d{1,7}$/.test(suffix)) highest = Math.max(highest, Number(suffix));
            }
        } catch {}
        return highest;
    }

    function summarizeReceipt(parsed) {
        const { ticket, resultLines } = parsed;
        if (!resultLines.length) return ticket.kind;
        if (ticket.kind === "检") return resultLines.slice(0, 2).join("；");
        if (ticket.kind === "钟") return resultLines.slice(0, 3).join("；");
        if (ticket.kind === "事") return resultLines.join("；");
        const unitTail = resultLines.filter(line => /\d+\/\d+\s+盾\d+/.test(line));
        return unitTail.length ? unitTail.join(" | ") : resultLines.slice(-2).join("；");
    }

    function parseCombatUnits(parsed) {
        const afterMap = new Map();
        for (const line of parsed.resultLines) {
            const match = /^(\S+)\s+(\d+)\/(\d+)\s+盾(\d+)/.exec(line);
            if (match) afterMap.set(match[1], { hp: Number(match[2]), max: Number(match[3]), shield: Number(match[4]) });
        }
        const units = [];
        for (const [unitName, base] of parsed.ticket.units) {
            const after = afterMap.get(unitName);
            units.push({
                name: unitName,
                kind: base.kind,
                hp: after ? after.hp : base.hp,
                max: after ? after.max : base.max,
                ac: base.ac,
                shield: after ? after.shield : base.shield,
            });
        }
        return units;
    }

    function rebuildLedger(chat, scope, store) {
        const settledIds = new Set();
        const history = [];
        const derivedClocks = new Map();
        let maxReceiptId = 0;
        let lastCombatReceiptId = 0;
        let combatRound = 0;
        let combatUnits = [];
        let combatConcluded = false;

        for (let idx = 0; idx < chat.length; idx += 1) {
            const msg = chat[idx];
            if (!msg || msg.is_system || typeof msg.mes !== "string") continue;
            const parsed = TwinD20.parseReceipt(msg.mes);
            if (parsed) {
                settledIds.add(parsed.id);
                maxReceiptId = Math.max(maxReceiptId, parsed.id);
                history.push({
                    id: parsed.id,
                    kind: parsed.ticket.kind,
                    subject: parsed.ticket.subject || (parsed.ticket.kind === "战" ? "战斗轮" : "裁定"),
                    summary: summarizeReceipt(parsed),
                    index: idx,
                    isUser: Boolean(msg.is_user),
                });
                if (parsed.ticket.kind === "钟") {
                    let [progress, goal] = parsed.ticket.progress;
                    let [danger, limit] = parsed.ticket.danger;
                    for (const line of parsed.resultLines) {
                        const match = /进度\s*\d+→(\d+)\/(\d+)\s*[;；]\s*危险\s*\d+→(\d+)\/(\d+)/.exec(line);
                        if (match) {
                            progress = Number(match[1]);
                            goal = Number(match[2]);
                            danger = Number(match[3]);
                            limit = Number(match[4]);
                            break;
                        }
                    }
                    derivedClocks.set(parsed.ticket.subject, {
                        key: parsed.ticket.subject,
                        subject: parsed.ticket.subject,
                        progress,
                        goal,
                        danger,
                        limit,
                        win: parsed.ticket.stakes[0],
                        price: parsed.ticket.stakes[1],
                        loss: parsed.ticket.stakes[2],
                        source: "chat",
                        lastId: parsed.id,
                    });
                } else if (parsed.ticket.kind === "战") {
                    combatRound = combatConcluded || lastCombatReceiptId === 0 ? 1 : combatRound + 1;
                    combatUnits = parseCombatUnits(parsed);
                    lastCombatReceiptId = parsed.id;
                    combatConcluded = false;
                }
                continue;
            }
            if (!msg.is_user && lastCombatReceiptId > 0 && !msg.mes.includes("【待骰")) {
                if (/(?:战斗结束|交战结束|脱离战斗|成功脱战|撤退成功|敌人全部倒下|敌方投降|停火结束)/.test(msg.mes)) {
                    combatConcluded = true;
                }
            }
        }

        const clocks = [];
        for (const clock of derivedClocks.values()) {
            const override = store.clockOverrides?.[clock.subject];
            if (override?.closed) continue;
            const merged = {
                ...clock,
                progress: override && Number.isInteger(override.progress) ? Math.max(0, Math.min(clock.goal, override.progress)) : clock.progress,
                danger: override && Number.isInteger(override.danger) ? Math.max(0, Math.min(clock.limit, override.danger)) : clock.danger,
            };
            if (merged.progress >= merged.goal || merged.danger >= merged.limit) continue;
            clocks.push(merged);
        }
        for (const manual of store.manualClocks || []) {
            if (clocks.some(item => item.subject === manual.subject)) continue;
            if (manual.progress >= manual.goal || manual.danger >= manual.limit) continue;
            clocks.push({ ...manual, key: manual.subject, source: "manual" });
        }

        let combat = { active: false, round: 0, units: [], sourceReceiptId: lastCombatReceiptId };
        if (store.combatOverride && store.combatOverride.sourceReceiptId === lastCombatReceiptId) {
            combat = {
                active: Boolean(store.combatOverride.active),
                round: store.combatOverride.round || combatRound || 1,
                units: Array.isArray(store.combatOverride.units) ? store.combatOverride.units.map(u => ({ ...u })) : [],
                sourceReceiptId: lastCombatReceiptId,
            };
        } else if (lastCombatReceiptId > (store.combatClosedAtId || 0) && !combatConcluded) {
            if (combatUnits.filter(unit => unit.hp > 0).length >= 2) {
                combat = { active: true, round: combatRound || 1, units: combatUnits, sourceReceiptId: lastCombatReceiptId };
            }
        }

        const autoNextId = Math.max(maxReceiptId, maxLedgerIdForScope(scope)) + 1;
        const nextTicketId = Math.max(autoNextId, store.minNextId || 1);
        return { settledIds, history: history.slice(-10).reverse(), clocks, combat, nextTicketId, autoNextId, maxReceiptId };
    }

    function detectTradeChoice(messageText, parsedReceipt) {
        if (!parsedReceipt || parsedReceipt.ticket.kind !== "检") return { pending: false, note: "" };
        if (!parsedReceipt.resultLines.some(line => line.includes("停下等玩家选"))) return { pending: false, note: "" };
        const normalized = messageText.normalize("NFKC").replace(/[\u200b-\u200d\ufeff]/g, "");
        const extra = normalized.replace(parsedReceipt.raw, "").trim();
        const decided = /(接受|支付|同意|愿意|付代价|换取|放弃|不付|拒绝|按失败|算失败|不接受)/.test(extra);
        return { pending: !decided, note: extra };
    }

    function findConfirmedTrade(chat, entry) {
        if (!entry?.isUser) return null;
        const text = entry.text.normalize("NFKC").replace(/[\u200b-\u200d\ufeff]/g, "").trim();
        const match = /^【交易确认\s*#?(\d{1,7})】/.exec(text);
        if (!match) return null;
        for (let idx = entry.index - 1; idx >= 0; idx -= 1) {
            const previous = chat[idx];
            if (!previous || previous.is_system || typeof previous.mes !== "string") continue;
            if (!previous.is_user) return null;
            const receipt = TwinD20.parseReceipt(previous.mes);
            if (!receipt || receipt.id !== Number(match[1]) || !detectTradeChoice(previous.mes, receipt).pending
                || detectTradeChoice(text, receipt).pending) return null;
            return { receipt, note: text };
        }
        return null;
    }

    function extractLatestMessages(chat) {
        let lastNonSystem = null;
        let prevNonSystem = null;
        let lastGm = null;
        let prevGm = null;
        for (let idx = chat.length - 1; idx >= 0; idx -= 1) {
            const msg = chat[idx];
            if (!msg || msg.is_system || typeof msg.mes !== "string") continue;
            const entry = { index: idx, message: msg, text: msg.mes, isUser: Boolean(msg.is_user) };
            if (!lastNonSystem) lastNonSystem = entry;
            else if (!prevNonSystem) prevNonSystem = entry;
            if (!entry.isUser) {
                if (!lastGm) lastGm = entry;
                else if (!prevGm) prevGm = entry;
            }
            if (lastNonSystem && prevNonSystem && lastGm && prevGm) break;
        }
        return { lastNonSystem, prevNonSystem, lastGm, prevGm };
    }

    function auditLatestGm(info) {
        if (!info.active || info.generating || !info.lastGm || info.lastNonSystem?.index !== info.lastGm.index) {
            return { status: "ok", issues: [] };
        }
        const raw = info.lastGm.text.normalize("NFKC").replace(/[\u200b-\u200d\ufeff]/g, "");
        const issues = [];
        const beginIdx = raw.indexOf("【待骰");
        const sealIdx = raw.indexOf("【封盘】");
        const outsideTicket = beginIdx !== -1 && sealIdx > beginIdx
            ? `${raw.slice(0, beginIdx)}\n${raw.slice(sealIdx + 4)}`
            : raw;

        const hasFakeReceipt = /【裁定(?:\s*#?\d+|完)?】|——实掷——/.test(raw);
        const hasInlineRoll = /(?:^|[^\w])(?:1?d20|d20)\s*(?:[=＝]|\[[\d,\s]+\]|[(（]\d+[)）])/i.test(outsideTicket)
            || /(?:掷出|投出|骰出|摇出|检定结果|投掷结果|骰面|掷骰结果)\s*[：:=＝]?\s*(?:d20\s*)?\d{1,2}\b/i.test(outsideTicket)
            || /(?:天然|自然)\s*(?:1|20)(?=[^。！？\n]{0,12}(?:大成功|大失败|重击|失手|命中|成功|失败))/i.test(outsideTicket);
        if (hasFakeReceipt || hasInlineRoll) {
            issues.push({
                code: "SELF_ROLL",
                level: "error",
                title: "疑似偷跑自骰或模仿裁定回执",
                detail: hasFakeReceipt ? "GM 正文包含【裁定】/【裁定完】或实掷标记。" : "GM 正文直接给出了 d20 点数或投掷结果。",
                fixHint: "删除自行报出的骰点与裁定结果，改发标准【待骰】…【封盘】并在封盘后立刻停笔。",
            });
        }

        if (sealIdx !== -1) {
            const afterSeal = raw.slice(raw.lastIndexOf("【封盘】") + 4);
            const trailing = afterSeal
                .replace(/```[\s\S]*?```/g, "")
                .replace(/<\/?(?:small|reply|begin\s+reply|div|span|details|summary|br)\b[^>]*>/gi, "")
                .replace(/<!--[\s\S]*?-->/g, "")
                .trim();
            const hasPanelAfterSeal = /<panel_info>|\[状态\]/i.test(afterSeal);
            if (hasPanelAfterSeal || trailing.length > 15) {
                issues.push({
                    code: "LEAK_AFTER_SEAL",
                    level: "error",
                    title: "封盘后继续偷写结果或面板",
                    detail: hasPanelAfterSeal ? "【封盘】之后附带了状态面板更新。" : `【封盘】之后仍有 ${trailing.length} 字正文。`,
                    fixHint: "严格在【封盘】一行后立刻停笔，删除封盘后的结果叙述与状态变动。",
                });
            }
        }

        if (raw.includes("【待骰") || raw.includes("【封盘】")) {
            if (info.ticketError) {
                issues.push({
                    code: "BAD_TICKET",
                    level: "error",
                    title: "待骰单格式无效",
                    detail: info.ticketError,
                    fixHint: `按双界 D20 格式重发合法【待骰 ${info.expectedTicketId}】…【封盘】，不要混单或缺少参数。`,
                });
            } else if (info.ticket) {
                const allowedReissue = info.reissuableId && info.ticket.id === info.reissuableId;
                if (info.ticket.id !== info.expectedTicketId && !allowedReissue && !info.receipt) {
                    issues.push({
                        code: "BAD_TICKET",
                        level: "error",
                        title: `票号错乱（收到 #${info.ticket.id}，预期 #${info.expectedTicketId}）`,
                        detail: "待骰票号应为最近已结票号 + 1。",
                        fixHint: `将待骰票号更正为 #${info.expectedTicketId} 并保留正确字段。`,
                    });
                }
            }
        }

        if (info.prevNonSystem?.isUser) {
            const prevReceipt = info.prevConfirmedTrade?.receipt || TwinD20.parseReceipt(info.prevNonSystem.text);
            if (prevReceipt && (info.prevConfirmedTrade || !detectTradeChoice(info.prevNonSystem.text, prevReceipt).pending)) {
                if (info.ticket && info.ticket.id === prevReceipt.id) {
                    issues.push({
                        code: "MISSING_SETTLEMENT",
                        level: "warn",
                        title: `重复发出已裁定票号 #${prevReceipt.id}`,
                        detail: "上一楼玩家已发回该票裁定，GM 不应原号重发待骰单。",
                        fixHint: `停止重复开单，严格按玩家发回的【裁定 ${prevReceipt.id}】结算后果并恢复原面板。`,
                    });
                } else if (!info.ticket && info.world !== "generic") {
                    const hasPanel = info.world === "atalan" ? /<panel_info>/i.test(raw) : /\[状态\]/.test(raw);
                    const mentionsId = new RegExp(`(?:#|票号\\D{0,4}|裁定\\D{0,2})${prevReceipt.id}\\b`).test(raw);
                    if (!hasPanel && !mentionsId) {
                        issues.push({
                            code: "MISSING_SETTLEMENT",
                            level: "warn",
                            title: `可能漏记回执 #${prevReceipt.id} 或未恢复面板`,
                            detail: "上一楼为裁定回执，但本条回复未检测到票号记录与原状态面板。",
                            fixHint: `按【裁定 ${prevReceipt.id}】落实数值变化、恢复原角色面板并注明已结票号 #${prevReceipt.id}。`,
                        });
                    }
                }
            } else if (!prevReceipt && info.combat.active && !info.ticket && !raw.includes("【待骰")) {
                const playerCombatMove = /(攻击|射击|开火|挥剑|劈砍|施法|法术|元素矢|束缚|治疗|冲锋|瞄准|格挡|掩体|反击|舰炮|发射|火炮|近战|远程)/.test(info.prevNonSystem.text);
                const endedCombat = /(战斗结束|交战结束|脱离战斗|脱战|撤退成功|停火|投降|结束战斗)/.test(raw);
                if (playerCombatMove && !endedCombat) {
                    issues.push({
                        code: "MISSING_SETTLEMENT",
                        level: "warn",
                        title: "战斗回合疑似漏开战斗单",
                        detail: "当前处于战斗态且玩家已宣言战斗动作，但 GM 未发本轮【待骰】也未宣告脱战。",
                        fixHint: `按当前账本单位状态发出本轮战斗【待骰 ${info.expectedTicketId}】…【封盘】并停笔。`,
                    });
                }
            }
        }
        return { status: issues.some(item => item.level === "error") ? "error" : issues.length ? "warn" : "ok", issues };
    }

    function buildCorrectionInstruction(audit, expectedId) {
        if (!audit?.issues?.length) return "";
        return `请修正上一条回复的规则违规（下一合法票号 #${expectedId}）：\n${audit.issues.map((item, idx) => `${idx + 1}. ${item.title}：${item.fixHint}`).join("\n")}`;
    }

    function buildPrompt(info, pendingCorrection) {
        if (!info.active) return "";
        const lines = ["【双界D20·主动裁判状态】"];
        if (info.world === "atalan") lines.push("世界模式：阿塔兰（常规叙事保留原 <panel_info> 与 <timeline> 格式，当前状态内记录已结票号）。");
        else if (info.world === "space") lines.push("世界模式：星际（常规叙事严格保留冰泉夜航 [状态]...[/状态] 字段与顺序，健康保持纯数字，状态行记录已结票号）。");
        else lines.push("世界模式：通用（常规叙事保持本角色卡既有格式）。");

        lines.push(info.phase === "awaiting_roll" && info.ticket
            ? `票号状态：当前待骰 #${info.ticket.id}（尚未收到玩家本地裁定）；下一新票号 #${info.nextTicketId}。`
            : `下一合法票号：#${info.nextTicketId}。`);

        if (info.clocks.length) {
            lines.push(`活跃时钟：${info.clocks.map(c => `${c.subject}(进${c.progress}/${c.goal},危${c.danger}/${c.limit})`).join("；")}。`);
        }
        if (info.combat.active && info.combat.units.length) {
            lines.push(`战斗账本（第${info.combat.round}轮）：${info.combat.units.map(u => `${u.kind} ${u.name} ${u.hp}/${u.max} AC${u.ac} 盾${u.shield}${u.hp ? "" : "(失能)"}`).join("；")}。`);
        }

        if (info.phase === "awaiting_roll" && info.ticket) {
            lines.push(`阶段指令：待骰单 #${info.ticket.id} 尚未收到玩家本地裁定回执。严禁写出成败结果、暗示点数、扣资源或推进时间；只可澄清规则、沿用原号 #${info.ticket.id} 更正待骰单，或接受撤回未掷行动。`);
        } else if (info.phase === "awaiting_trade" && info.tradeReceipt) {
            const [win, price, loss] = info.tradeReceipt.ticket.stakes;
            lines.push(`阶段指令：#${info.tradeReceipt.id} 结果为「差一点」且玩家尚未表态。先请玩家确认是否支付「${price}」换取「${win}」（否则按「${loss}」结算），确认前不得代选、不得重掷。`);
        } else if (info.phase === "resolving_receipt" && info.pendingReceipt) {
            const choicePart = info.tradeChoiceNote ? `；玩家补充选择：${info.tradeChoiceNote.slice(0, 80)}` : "";
            lines.push(`阶段指令：本轮必须严格落地玩家回执 #${info.pendingReceipt.id}（${summarizeReceipt(info.pendingReceipt)}${choicePart}）。不得重掷、不得削弱成功或把失败洗成成功、不得漏扣资源；按实值更新状态并恢复原面板，记录已结票号 #${info.pendingReceipt.id}。`);
        } else if (info.phase === "combat") {
            lines.push(`阶段指令：战斗中。轮初先公开敌方可见意图，等玩家宣言行动后再按上述账本开本轮【待骰 ${info.nextTicketId}】…【封盘】并立刻停笔；若战斗已结束请明确宣告脱战。`);
        } else {
            lines.push(`阶段指令：常规推进。仅在成败皆可能且代价真会改变局面时，先一句话交代目标/依据/阻力/危险，再发【待骰 ${info.nextTicketId}】…【封盘】并立刻停笔，封盘后禁止再写结果或面板；严禁自报骰面或模仿【裁定】。`);
        }

        if (!info.hasRulebook) {
            lines.push("格式速查：检定「检 行动短名 属性值 等级 熟/生 净修 优/平/劣 DC」+「约 成|差一点代价|败」；双时钟「钟 行动 ... 进/满 危/满」+「约 成|阻力|危满」；随机事件「事 区段 1-3」；战斗先列「人/S/M/L/XL/XXL 名 HP/满 AC 盾」再列「攻/术/疗」，可附「耗 持有者 资源 现值 扣量」。");
        }
        if (pendingCorrection && pendingCorrection.scope === info.scope && pendingCorrection.instruction) {
            lines.push(`【本次纠偏要求】${pendingCorrection.instruction}`);
        }
        return lines.join("\n");
    }

    return {
        attrs, attrFullNames, localChatPrefix, errorText, cloneData, sanitizeTokenName,
        defaultChatStore, normalizeChatStore, readChatStore, currentScope,
        detectActivation, detectWorldMode, parsePanelStats, summarizeReceipt,
        rebuildLedger, detectTradeChoice, findConfirmedTrade, extractLatestMessages, auditLatestGm,
        buildCorrectionInstruction, buildPrompt,
    };
})();

const TwinD20UI = (() => {
    "use strict";
    const styleText = (widgetId) => `
        .twin-d20-panel { box-sizing: border-box; min-width: 0; max-width: 100%; padding: .75em; border: 1px solid #515765; border-radius: .65em; background: #22252d; color: #f1f2f4; overflow-wrap: anywhere; font-size: .94em; }
        .twin-d20-panel * { box-sizing: border-box; min-width: 0; }
        .twin-d20-panel .twin-d20-heading { display: flex; align-items: center; justify-content: space-between; gap: .5em; margin-bottom: .6em; }
        .twin-d20-panel .twin-d20-enable { display: inline-flex; align-items: center; gap: .4em; margin: 0; white-space: nowrap; color: inherit; cursor: pointer; }
        .twin-d20-panel .twin-d20-enable input, .twin-d20-panel .twin-d20-exp input { flex: none; width: auto; height: auto; margin: 0; accent-color: #d4bb80; }
        .twin-d20-panel .twin-d20-version { padding: .12em .55em; border-radius: 999px; background: #343946; border: 1px solid #5d6475; color: #e2cfa0; font-size: .82em; white-space: nowrap; }
        .twin-d20-panel .twin-d20-tabs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .35em; margin-bottom: .65em; }
        .twin-d20-panel .twin-d20-tab { padding: .42em .3em; border: 1px solid #4c5363; border-radius: .4em; background: #2d313c; color: #c7ccd6; cursor: pointer; font-size: .9em; white-space: nowrap; }
        .twin-d20-panel .twin-d20-tab[data-active='1'] { background: #474e5e; border-color: #d4bb80; color: #fff; font-weight: bold; }
        .twin-d20-panel .twin-d20-pane[hidden] { display: none !important; }
        .twin-d20-panel .twin-d20-state { display: flex; align-items: center; justify-content: space-between; gap: .5em; padding: .52em .68em; border-radius: .45em; background: #323642; font-weight: bold; }
        .twin-d20-panel .twin-d20-state-text { display: inline-flex; align-items: center; gap: .5em; }
        .twin-d20-panel .twin-d20-state-text::before { content: ''; flex: none; width: .6em; height: .6em; border-radius: 50%; background: #9aa3b5; }
        .twin-d20-panel .twin-d20-state[data-kind='ready'] .twin-d20-state-text::before { background: #ebc875; }
        .twin-d20-panel .twin-d20-state[data-kind='done'] .twin-d20-state-text::before, .twin-d20-panel .twin-d20-state[data-kind='idle'] .twin-d20-state-text::before { background: #84d4a5; }
        .twin-d20-panel .twin-d20-state[data-kind='combat'] .twin-d20-state-text::before { background: #f28b82; }
        .twin-d20-panel .twin-d20-state[data-kind='trade'] .twin-d20-state-text::before, .twin-d20-panel .twin-d20-state[data-kind='resolving'] .twin-d20-state-text::before { background: #8ab4f8; }
        .twin-d20-panel .twin-d20-state[data-kind='error'] .twin-d20-state-text::before { background: #ff7b72; }
        .twin-d20-panel .twin-d20-badge { padding: .12em .45em; border-radius: .35em; font-size: .78em; font-weight: normal; white-space: nowrap; background: #26382f; color: #9ae6b4; border: 1px solid #3c6e53; }
        .twin-d20-panel .twin-d20-badge[data-level='warn'] { background: #42361f; color: #f6d37b; border-color: #8c6d2c; }
        .twin-d20-panel .twin-d20-badge[data-level='error'] { background: #462426; color: #ffa6a1; border-color: #9e4347; }
        .twin-d20-panel .twin-d20-badge[data-level='muted'] { background: #2d313c; color: #9aa3b5; border-color: #4a5160; }
        .twin-d20-panel .twin-d20-section { margin-top: .65em; }
        .twin-d20-panel .twin-d20-label { font-size: .86em; color: #cfd4de; font-weight: 600; margin-bottom: .3em; }
        .twin-d20-panel .twin-d20-sub { font-size: .82em; color: #aeb5c4; margin-top: .3em; white-space: pre-wrap; }
        .twin-d20-panel .twin-d20-seg { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .3em; }
        .twin-d20-panel .twin-d20-seg-btn { padding: .38em .25em; border: 1px solid #52596a; border-radius: .35em; background: #2e323d; color: #cfd4de; cursor: pointer; font-size: .86em; white-space: nowrap; }
        .twin-d20-panel .twin-d20-seg-btn[data-active='1'] { background: #4a5366; border-color: #d4bb80; color: #fff; font-weight: bold; }
        .twin-d20-panel .twin-d20-row { display: flex; align-items: center; justify-content: space-between; gap: .45em; margin-top: .6em; }
        .twin-d20-panel .twin-d20-row .twin-d20-label { margin-bottom: 0; white-space: nowrap; }
        .twin-d20-panel .twin-d20-select, .twin-d20-panel .twin-d20-input { width: 100%; padding: .35em .5em; border: 1px solid #586074; border-radius: .35em; background: #1a1d24; color: #f1f2f4; font-size: .88em; }
        .twin-d20-panel .twin-d20-input-num { width: 5.2em; flex: none; }
        .twin-d20-panel .twin-d20-exp { display: flex; align-items: flex-start; gap: .45em; margin-top: .65em; padding: .48em .58em; border-radius: .4em; background: #2c2824; border: 1px solid #725d3a; color: #ebd7ad; font-size: .84em; line-height: 1.4; cursor: pointer; }
        .twin-d20-panel .twin-d20-details, .twin-d20-panel .twin-d20-preview, .twin-d20-panel .twin-d20-feedback, .twin-d20-panel .twin-d20-test-result { white-space: pre-wrap; margin-top: .55em; font-size: .88em; }
        .twin-d20-panel .twin-d20-details { color: #ffb3aa; }
        .twin-d20-panel .twin-d20-hint, .twin-d20-panel .twin-d20-test-result { color: #c7ccd6; font-size: .85em; margin-top: .45em; }
        .twin-d20-panel .twin-d20-feedback { color: #9ae6b4; }
        .twin-d20-panel .twin-d20-details:empty, .twin-d20-panel .twin-d20-preview:empty, .twin-d20-panel .twin-d20-hint:empty, .twin-d20-panel .twin-d20-feedback:empty, .twin-d20-panel .twin-d20-test-result:empty { display: none; }
        .twin-d20-panel .twin-d20-actions { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: .45em; margin-top: .7em; }
        .twin-d20-panel .menu_button { width: 100%; margin: 0; padding: .45em .35em; background: #414756; border: 1px solid #6b7488; color: #fff; white-space: nowrap; font-size: .86em; }
        .twin-d20-panel .menu_button:hover { background: #50586b; }
        .twin-d20-panel .twin-d20-mini-btn { width: auto; flex: none; padding: .26em .55em; font-size: .8em; }
        .twin-d20-panel .twin-d20-prompt-box { margin: .55em 0 0; padding: .55em; border-radius: .4em; background: #171a20; border: 1px solid #454c5c; color: #d5dae5; white-space: pre-wrap; font-size: .8em; max-height: 14em; overflow: auto; }
        .twin-d20-panel .twin-d20-prompt-box[hidden], .twin-d20-panel .twin-d20-form[hidden] { display: none !important; }
        .twin-d20-panel .twin-d20-card { padding: .55em; border-radius: .45em; background: #2b2f3a; border: 1px solid #464d5e; margin-top: .55em; }
        .twin-d20-panel .twin-d20-form { display: flex; flex-direction: column; gap: .45em; }
        .twin-d20-panel .twin-d20-grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: .4em; }
        .twin-d20-panel .twin-d20-grid3 { display: grid; grid-template-columns: 1.4fr 1fr 1fr; gap: .35em; }
        .twin-d20-panel .twin-d20-grid4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .35em; }
        .twin-d20-panel .twin-d20-list { display: flex; flex-direction: column; gap: .4em; margin-top: .4em; }
        .twin-d20-panel .twin-d20-item { padding: .48em .55em; border-radius: .4em; background: #2a2e39; border: 1px solid #454c5d; font-size: .85em; }
        .twin-d20-panel .twin-d20-item-head { display: flex; align-items: center; justify-content: space-between; gap: .4em; margin-bottom: .3em; }
        .twin-d20-panel .twin-d20-item-controls { display: flex; align-items: center; flex-wrap: wrap; gap: .35em; }
        .twin-d20-panel .twin-d20-step { display: inline-flex; align-items: center; gap: .25em; background: #1e212a; border: 1px solid #464d5d; border-radius: .35em; padding: .15em .35em; }
        .twin-d20-panel .twin-d20-step button { padding: .05em .4em; border: 0; border-radius: .25em; background: #3b4252; color: #fff; cursor: pointer; }
        .twin-d20-panel .twin-d20-empty { color: #969eae; font-size: .84em; padding: .35em 0; }
        .twin-d20-dialog { box-sizing: border-box; width: min(34rem, calc(100vw - 2rem)); max-height: calc(100vh - 2rem); overflow: auto; border: 1px solid #717a8c; border-radius: .7em; background: #22252d; color: #f1f2f4; }
        .twin-d20-dialog::backdrop { background: #000a; }
        .twin-d20-dialog > .menu_button { display: block; margin: .8em 0 0 auto; padding: .5em 1.2em; background: #454b59; border: 1px solid #717a8c; color: #fff; }
        #${widgetId} { margin: 10px 0; padding: 10px 14px; border: 1px solid #caae7688; border-radius: 10px; background: #1e212a; color: #f1f2f4; white-space: pre-wrap; overflow-wrap: anywhere; font-size: .92em; line-height: 1.55; }
        #${widgetId} .twin-d20-msg-actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
        #${widgetId} .twin-d20-msg-actions .menu_button { width: auto; margin: 0; padding: 6px 11px; }
        #${widgetId} .twin-d20-audit-box { margin-top: 8px; padding: 8px 10px; border-radius: 8px; border: 1px solid #b55457; background: #3b2023; color: #ffd4d1; }
        #${widgetId} .twin-d20-audit-box[data-level='warn'] { border-color: #a68232; background: #392f1b; color: #f8e3ab; }
        #${widgetId} .twin-d20-trade-box { margin-top: 8px; padding: 8px 10px; border-radius: 8px; border: 1px solid #567eb8; background: #1e2a3b; color: #d5e6ff; }
        #${widgetId} [hidden] { display: none !important; }
    `;

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function setText(node, text) {
        if (node && node.textContent !== text) node.textContent = text;
    }

    function makeSelect(options, onChange) {
        const select = el("select", "twin-d20-select");
        for (const [value, label] of options) {
            const opt = el("option", "", label);
            opt.value = value;
            select.append(opt);
        }
        select.addEventListener("change", () => onChange(select.value));
        return select;
    }

    function createView(version, hooks) {
        const panel = el("div", "twin-d20-panel");
        const heading = el("div", "twin-d20-heading");
        const label = el("label", "twin-d20-enable");
        const checkbox = el("input");
        checkbox.type = "checkbox";
        checkbox.addEventListener("change", () => hooks.onToggleEnabled(checkbox.checked));
        label.append(checkbox, el("span", "", "启用裁判"));
        heading.append(label, el("div", "twin-d20-version", `v${version}`));

        const tabs = el("div", "twin-d20-tabs");
        const tabButtons = {};
        for (const [id, title] of [["overview", "总览"], ["ledger", "账本"], ["quick", "快捷开单"]]) {
            const btn = el("button", "twin-d20-tab", title);
            btn.type = "button";
            btn.dataset.tab = id;
            btn.addEventListener("click", () => hooks.onSwitchTab(id));
            tabButtons[id] = btn;
            tabs.append(btn);
        }

        const overviewPane = el("div", "twin-d20-pane");
        const stateRow = el("div", "twin-d20-state");
        stateRow.setAttribute("role", "status");
        stateRow.setAttribute("aria-live", "polite");
        const stateText = el("span", "twin-d20-state-text");
        const auditBadge = el("span", "twin-d20-badge");
        stateRow.append(stateText, auditBadge);

        const modeGroup = el("div", "twin-d20-section");
        modeGroup.append(el("div", "twin-d20-label", "本聊主动模式"));
        const modeSeg = el("div", "twin-d20-seg");
        const modeButtons = {};
        for (const [val, title] of [["auto", "自动"], ["on", "强制开启"], ["off", "本聊关闭"]]) {
            const btn = el("button", "twin-d20-seg-btn", title);
            btn.type = "button";
            btn.addEventListener("click", () => hooks.onSetChatMode(val));
            modeButtons[val] = btn;
            modeSeg.append(btn);
        }
        const reasonText = el("div", "twin-d20-sub");
        modeGroup.append(modeSeg, reasonText);

        const worldRow = el("div", "twin-d20-row");
        worldRow.append(el("span", "twin-d20-label", "世界模式"));
        const worldSelect = makeSelect([["auto", "自动识别"], ["atalan", "阿塔兰"], ["space", "星际"], ["generic", "通用"]], hooks.onSetWorldMode);
        worldRow.append(worldSelect);

        const expWrap = el("label", "twin-d20-exp");
        const expCheckbox = el("input");
        expCheckbox.type = "checkbox";
        expCheckbox.addEventListener("change", () => hooks.onToggleAutoRegen(expCheckbox.checked));
        expWrap.append(expCheckbox, el("span", "", "实验：自骰/封盘偷写时自动重生成（每轮至多 1 次）"));

        const details = el("div", "twin-d20-details");
        const preview = el("div", "twin-d20-preview");
        const hint = el("div", "twin-d20-hint");
        const feedback = el("div", "twin-d20-feedback");
        const actions = el("div", "twin-d20-actions");
        const testBtn = el("button", "menu_button", "试掷 D20");
        const recheckBtn = el("button", "menu_button", "重新检测");
        const promptToggleBtn = el("button", "menu_button", "注入预览");
        testBtn.type = recheckBtn.type = promptToggleBtn.type = "button";
        testBtn.addEventListener("click", hooks.onTestRoll);
        recheckBtn.addEventListener("click", hooks.onRecheck);
        promptToggleBtn.addEventListener("click", hooks.onTogglePromptPreview);
        actions.append(testBtn, recheckBtn, promptToggleBtn);
        const testResult = el("div", "twin-d20-test-result");
        const promptBox = el("pre", "twin-d20-prompt-box");
        overviewPane.append(stateRow, modeGroup, worldRow, expWrap, details, preview, hint, feedback, actions, testResult, promptBox);

        const ledgerPane = el("div", "twin-d20-pane");
        const ticketBar = el("div", "twin-d20-row twin-d20-card");
        const ticketInput = el("input", "twin-d20-input twin-d20-input-num");
        ticketInput.type = "number";
        ticketInput.min = "1";
        const ticketApply = el("button", "menu_button twin-d20-mini-btn", "应用");
        const ticketReset = el("button", "menu_button twin-d20-mini-btn", "重算");
        ticketApply.type = ticketReset.type = "button";
        ticketApply.addEventListener("click", () => hooks.onSetMinTicket(ticketInput.value));
        ticketReset.addEventListener("click", hooks.onResetMinTicket);
        ticketBar.append(el("span", "twin-d20-label", "下一票号"), ticketInput, ticketApply, ticketReset);

        const clocksHeader = el("div", "twin-d20-row");
        const addClockToggle = el("button", "menu_button twin-d20-mini-btn", "+ 新增");
        addClockToggle.type = "button";
        addClockToggle.addEventListener("click", hooks.onToggleAddClock);
        clocksHeader.append(el("span", "twin-d20-label", "活跃进度 / 危险钟"), addClockToggle);

        const addClockForm = el("div", "twin-d20-card twin-d20-form");
        const clockNameInput = el("input", "twin-d20-input");
        clockNameInput.placeholder = "时钟名称（如 追查证人）";
        clockNameInput.addEventListener("input", () => hooks.onClockDraft("subject", clockNameInput.value));
        const clockLimitsRow = el("div", "twin-d20-grid2");
        const clockGoalSelect = makeSelect([["4", "进度上限 4"], ["6", "进度上限 6"], ["8", "进度上限 8"]], v => hooks.onClockDraft("goal", v));
        const clockLimitSelect = makeSelect([["4", "危险上限 4"], ["6", "危险上限 6"]], v => hooks.onClockDraft("limit", v));
        clockLimitsRow.append(clockGoalSelect, clockLimitSelect);
        const clockSaveBtn = el("button", "menu_button twin-d20-mini-btn", "添加时钟");
        clockSaveBtn.type = "button";
        clockSaveBtn.addEventListener("click", hooks.onAddClock);
        addClockForm.append(clockNameInput, clockLimitsRow, clockSaveBtn);

        const clocksList = el("div", "twin-d20-list");
        const combatHeader = el("div", "twin-d20-row");
        const combatTitle = el("span", "twin-d20-label", "战斗账本");
        const endCombatBtn = el("button", "menu_button twin-d20-mini-btn", "结束战斗");
        endCombatBtn.type = "button";
        endCombatBtn.addEventListener("click", hooks.onEndCombat);
        combatHeader.append(combatTitle, endCombatBtn);
        const combatList = el("div", "twin-d20-list");
        const historyList = el("div", "twin-d20-list");
        ledgerPane.append(ticketBar, clocksHeader, addClockForm, clocksList, combatHeader, combatList, el("div", "twin-d20-label", "最近已结票据"), historyList);

        const quickPane = el("div", "twin-d20-pane");
        const eventCard = el("div", "twin-d20-card twin-d20-form");
        eventCard.append(el("div", "twin-d20-label", "随机事件（事）"));
        const eventRow = el("div", "twin-d20-grid2");
        const eventLocInput = el("input", "twin-d20-input");
        eventLocInput.placeholder = "区段名（如 旧航路）";
        eventLocInput.addEventListener("input", () => hooks.onQuickDraft("eventLocation", eventLocInput.value));
        const eventRiskSelect = makeSelect([["1", "风险 1 · 偏僻"], ["2", "风险 2 · 争夺"], ["3", "风险 3 · 敌控"]], v => hooks.onQuickDraft("eventRisk", v));
        eventRow.append(eventLocInput, eventRiskSelect);
        const eventRollBtn = el("button", "menu_button", "立即抽事件并填入");
        eventRollBtn.type = "button";
        eventRollBtn.addEventListener("click", hooks.onRunQuickEvent);
        eventCard.append(eventRow, eventRollBtn);

        const checkCard = el("div", "twin-d20-card twin-d20-form");
        checkCard.append(el("div", "twin-d20-label", "手动检定（检）"));
        const checkNameInput = el("input", "twin-d20-input");
        checkNameInput.placeholder = "行动短名（无空格标点）";
        checkNameInput.addEventListener("input", () => hooks.onQuickDraft("checkSubject", checkNameInput.value));
        const checkRow1 = el("div", "twin-d20-grid3");
        const checkAttrSelect = makeSelect(TwinD20Core.attrs.map(k => [k, `${k}（${TwinD20Core.attrFullNames[k]}）`]), hooks.onQuickAttrChange);
        const checkAttrValInput = el("input", "twin-d20-input");
        checkAttrValInput.type = "number";
        checkAttrValInput.min = "0";
        checkAttrValInput.max = "13";
        checkAttrValInput.addEventListener("input", () => hooks.onQuickDraft("checkAttrValue", checkAttrValInput.value));
        const checkLevelInput = el("input", "twin-d20-input");
        checkLevelInput.type = "number";
        checkLevelInput.min = "1";
        checkLevelInput.max = "99";
        checkLevelInput.addEventListener("input", () => hooks.onQuickDraft("checkLevel", checkLevelInput.value));
        checkRow1.append(checkAttrSelect, checkAttrValInput, checkLevelInput);

        const checkRow2 = el("div", "twin-d20-grid4");
        const checkTrainSelect = makeSelect([["熟", "熟"], ["生", "生"]], v => hooks.onQuickDraft("checkTraining", v));
        const checkModSelect = makeSelect([["-2", "修-2"], ["-1", "修-1"], ["0", "修+0"], ["1", "修+1"], ["2", "修+2"]], v => hooks.onQuickDraft("checkMod", v));
        const checkModeSelect = makeSelect([["平", "平"], ["优", "优"], ["劣", "劣"]], v => hooks.onQuickDraft("checkMode", v));
        const checkDcInput = el("input", "twin-d20-input");
        checkDcInput.type = "number";
        checkDcInput.min = "5";
        checkDcInput.max = "26";
        checkDcInput.addEventListener("input", () => hooks.onQuickDraft("checkDc", checkDcInput.value));
        checkRow2.append(checkTrainSelect, checkModSelect, checkModeSelect, checkDcInput);

        const checkWinInput = el("input", "twin-d20-input");
        checkWinInput.placeholder = "成功目标";
        checkWinInput.addEventListener("input", () => hooks.onQuickDraft("checkWin", checkWinInput.value));
        const checkPriceInput = el("input", "twin-d20-input");
        checkPriceInput.placeholder = "差一点可选代价";
        checkPriceInput.addEventListener("input", () => hooks.onQuickDraft("checkPrice", checkPriceInput.value));
        const checkLossInput = el("input", "twin-d20-input");
        checkLossInput.placeholder = "失败改变";
        checkLossInput.addEventListener("input", () => hooks.onQuickDraft("checkLoss", checkLossInput.value));
        const checkPreview = el("div", "twin-d20-sub");
        const checkRollBtn = el("button", "menu_button", "立即掷骰并填入");
        checkRollBtn.type = "button";
        checkRollBtn.addEventListener("click", hooks.onRunQuickCheck);
        checkCard.append(checkNameInput, checkRow1, checkRow2, checkWinInput, checkPriceInput, checkLossInput, checkPreview, checkRollBtn);

        const quickFeedback = el("div", "twin-d20-feedback");
        quickPane.append(eventCard, checkCard, quickFeedback);
        panel.append(heading, tabs, overviewPane, ledgerPane, quickPane);

        return {
            panel, checkbox, tabButtons, panes: { overview: overviewPane, ledger: ledgerPane, quick: quickPane },
            stateRow, stateText, auditBadge, modeButtons, reasonText, worldSelect, expCheckbox,
            details, preview, hint, feedback, testResult, promptBox, promptToggleBtn,
            ticketInput, addClockForm, clockNameInput, clockGoalSelect, clockLimitSelect, clocksList,
            combatTitle, endCombatBtn, combatList, historyList,
            eventLocInput, eventRiskSelect, checkNameInput, checkAttrSelect, checkAttrValInput,
            checkLevelInput, checkTrainSelect, checkModSelect, checkModeSelect, checkDcInput,
            checkWinInput, checkPriceInput, checkLossInput, checkPreview, quickFeedback,
        };
    }

    function renderLedger(view, snapshot, addClockDraft, showAddClockForm, hooks) {
        if (document.activeElement !== view.ticketInput) view.ticketInput.value = String(snapshot.nextTicketId || 1);
        view.addClockForm.hidden = !showAddClockForm;
        if (document.activeElement !== view.clockNameInput) view.clockNameInput.value = addClockDraft.subject;
        view.clockGoalSelect.value = addClockDraft.goal;
        view.clockLimitSelect.value = addClockDraft.limit;

        view.clocksList.replaceChildren();
        if (!snapshot.clocks.length) {
            view.clocksList.append(el("div", "twin-d20-empty", "当前无活跃进度/危险钟"));
        } else {
            for (const clock of snapshot.clocks) {
                const card = el("div", "twin-d20-item");
                const head = el("div", "twin-d20-item-head");
                head.append(el("b", "", clock.subject));
                const closeBtn = el("button", "menu_button twin-d20-mini-btn", "结案");
                closeBtn.type = "button";
                closeBtn.addEventListener("click", () => hooks.onAdjustClock(clock, "close", 0));
                head.append(closeBtn);

                const controls = el("div", "twin-d20-item-controls");
                for (const [field, text] of [["progress", `进 ${clock.progress}/${clock.goal}`], ["danger", `危 ${clock.danger}/${clock.limit}`]]) {
                    const step = el("div", "twin-d20-step");
                    const minus = el("button", "", "-");
                    const plus = el("button", "", "+");
                    minus.type = plus.type = "button";
                    minus.addEventListener("click", () => hooks.onAdjustClock(clock, field, -1));
                    plus.addEventListener("click", () => hooks.onAdjustClock(clock, field, 1));
                    step.append(el("span", "", text), minus, plus);
                    controls.append(step);
                }
                card.append(head, controls);
                view.clocksList.append(card);
            }
        }

        setText(view.combatTitle, snapshot.combat.active ? `战斗账本 · 第 ${snapshot.combat.round} 轮` : "战斗账本 · 未交战");
        view.endCombatBtn.hidden = !snapshot.combat.active;
        view.combatList.replaceChildren();
        if (!snapshot.combat.active || !snapshot.combat.units.length) {
            view.combatList.append(el("div", "twin-d20-empty", "当前未处于战斗状态"));
        } else {
            for (const unit of snapshot.combat.units) {
                const card = el("div", "twin-d20-item");
                const head = el("div", "twin-d20-item-head");
                head.append(el("b", "", `${unit.name} [${unit.kind}] · AC${unit.ac}${unit.hp ? "" : " · 失能"}`));
                const controls = el("div", "twin-d20-item-controls");
                for (const [field, text] of [["hp", `HP ${unit.hp}/${unit.max}`], ["shield", `盾 ${unit.shield}`]]) {
                    const step = el("div", "twin-d20-step");
                    const minus = el("button", "", "-1");
                    const plus = el("button", "", "+1");
                    minus.type = plus.type = "button";
                    minus.addEventListener("click", () => hooks.onAdjustUnit(unit.name, field, -1));
                    plus.addEventListener("click", () => hooks.onAdjustUnit(unit.name, field, 1));
                    step.append(el("span", "", text), minus, plus);
                    controls.append(step);
                }
                card.append(head, controls);
                view.combatList.append(card);
            }
        }

        view.historyList.replaceChildren();
        if (!snapshot.history.length) {
            view.historyList.append(el("div", "twin-d20-empty", "本聊尚无已结票据"));
        } else {
            for (const item of snapshot.history) {
                const row = el("div", "twin-d20-item");
                row.append(el("b", "", `#${item.id} [${item.kind}] ${item.subject}`), el("div", "twin-d20-sub", item.summary));
                view.historyList.append(row);
            }
        }
    }

    return { styleText, el, setText, createView, renderLedger };
})();

(() => {
    "use strict";
    const controllerKey = "__twinD20Controller";
    globalThis[controllerKey]?.dispose?.();
    const widgetId = "twin-d20-judge";
    const settingsId = "twin-d20-settings-drawer";
    const menuId = "twin-d20-menu-entry";
    const styleId = "twin-d20-style";
    const promptKey = "twin_d20_referee";
    const settingKey = "twin-d20:enabled";
    const settingsJsonKey = "twin-d20:settings";
    const version = "2.0.0";
    const context = () => globalThis.SillyTavern.getContext();
    const { el, setText } = TwinD20UI;
    const { errorText, cloneData, sanitizeTokenName, normalizeChatStore, readChatStore, currentScope } = TwinD20Core;
    const phaseMeta = {
        idle: { label: "常规推进", kind: "idle" },
        awaiting_roll: { label: "待玩家掷骰", kind: "ready" },
        awaiting_trade: { label: "差一点 · 待选择", kind: "trade" },
        resolving_receipt: { label: "待 GM 落地回执", kind: "resolving" },
        combat: { label: "战斗进行中", kind: "combat" },
    };

    let enabled = true;
    let globalSettings = { autoRegenOnViolation: false };
    let settingError = "";
    let popupError = "";
    let testMessage = "";
    let actionMessage = "";
    let autoRegenNotice = "";
    let activeTab = "overview";
    let showPromptPreview = false;
    let showAddClockForm = false;
    let snapshot = emptySnapshot("正在检测…");
    let settingsView;
    let menuView;
    let timer;
    let saveMetaTimer;
    let disposed = false;
    let eventSource;
    let popupOpen = false;
    let fallbackDialog;
    let ownedMenuContainer;
    let pendingCorrection = null;
    let lastInjectedPrompt = null;
    const autoRegenTried = new Set();
    const subscriptions = [];
    const quickDraft = {
        eventLocation: "旧航路", eventRisk: "2", checkSubject: "现场应对", checkAttr: "敏",
        checkAttrValue: "6", checkLevel: "1", checkTraining: "熟", checkMod: "0", checkMode: "平",
        checkDc: "13", checkWin: "顺利达成预期目标", checkPrice: "消耗额外时间或暴露线索",
        checkLoss: "行动受阻并引发不利变化", lastSyncedScope: "",
    };
    const addClockDraft = {
        subject: "", goal: "6", limit: "4", win: "达成阶段目标", price: "阻力上升", loss: "威胁全面爆发",
    };

    function emptySnapshot(state, extra = {}) {
        return {
            state, active: false, hasRulebook: false, reason: "", chatMode: "auto", worldMode: "auto",
            world: "generic", detectedWorld: "generic", phase: "idle", nextTicketId: 1, autoNextId: 1,
            expectedTicketId: 1, clocks: [], history: [], combat: { active: false, round: 0, units: [] },
            audit: { status: "ok", issues: [] }, panelStats: { attrs: {}, level: 1 }, promptText: "", ...extra,
        };
    }

    function loadGlobalConfig() {
        try {
            enabled = globalThis.localStorage.getItem(settingKey) !== "0";
            const raw = globalThis.localStorage.getItem(settingsJsonKey);
            globalSettings = raw ? { autoRegenOnViolation: Boolean(JSON.parse(raw)?.autoRegenOnViolation) } : { autoRegenOnViolation: false };
            settingError = "";
        } catch (error) {
            settingError = `无法读取设置：${errorText(error)}`;
        }
    }

    function saveGlobalConfig() {
        try {
            globalThis.localStorage.setItem(settingKey, enabled ? "1" : "0");
            globalThis.localStorage.setItem(settingsJsonKey, JSON.stringify(globalSettings));
            settingError = "";
        } catch (error) {
            settingError = `无法保存设置：${errorText(error)}`;
        }
    }

    loadGlobalConfig();

    function writeChatStore(ctx, scope, nextStore) {
        const clean = normalizeChatStore(nextStore);
        if (scope) {
            try { globalThis.localStorage.setItem(TwinD20Core.localChatPrefix + scope, JSON.stringify(clean)); } catch {}
        }
        if (!ctx) return;
        try {
            if (ctx.chatMetadata && typeof ctx.chatMetadata === "object") ctx.chatMetadata.twin_d20 = cloneData(clean);
            if (typeof ctx.updateChatMetadata === "function") ctx.updateChatMetadata({ twin_d20: cloneData(clean) }, false);
            if (typeof ctx.saveMetadata === "function") {
                clearTimeout(saveMetaTimer);
                saveMetaTimer = setTimeout(() => { if (!disposed) Promise.resolve(ctx.saveMetadata()).catch(() => {}); }, 250);
            }
        } catch {}
    }

    function mutateChatStore(updater) {
        const ctx = context();
        const scope = currentScope(ctx);
        if (!scope) return;
        const store = readChatStore(ctx, scope);
        updater(store);
        writeChatStore(ctx, scope, store);
        render();
    }

    function syncExtensionPrompt(ctx, promptText, force = false) {
        if (!ctx || typeof ctx.setExtensionPrompt !== "function") return;
        const value = String(promptText || "");
        if (!force && lastInjectedPrompt === value) return;
        try {
            ctx.setExtensionPrompt(promptKey, value, 1, 1, false, 0);
            lastInjectedPrompt = value;
        } catch {}
    }

    function inspect(options = {}) {
        try {
            const ctx = context();
            const chatId = ctx.getCurrentChatId?.() || ctx.chatId;
            if (!chatId) return emptySnapshot("未开聊天", { reason: "请先打开一个角色聊天" });
            const scope = currentScope(ctx);
            const chat = Array.isArray(ctx.chat) ? ctx.chat : [];
            const store = readChatStore(ctx, scope);
            const generating = options.forceNotGenerating
                ? false
                : Boolean(ctx.streamingProcessor || (typeof ctx.isGenerating === "function" && ctx.isGenerating()));
            const activation = TwinD20Core.detectActivation(ctx, chat, store, enabled);
            const worldInfo = TwinD20Core.detectWorldMode(ctx, chat, store);
            const ledgerInfo = TwinD20Core.rebuildLedger(chat, scope, store);
            const panelStats = TwinD20Core.parsePanelStats(chat);
            const { lastNonSystem, prevNonSystem, lastGm, prevGm } = TwinD20Core.extractLatestMessages(chat);
            const confirmedTrade = TwinD20Core.findConfirmedTrade(chat, lastNonSystem);
            const prevConfirmedTrade = TwinD20Core.findConfirmedTrade(chat, prevNonSystem);

            let reissuableId = null;
            if (prevGm && prevGm.text.includes("【待骰")) {
                try {
                    const prevTicket = TwinD20.parse(prevGm.text);
                    if (!ledgerInfo.settledIds.has(prevTicket.id)) reissuableId = prevTicket.id;
                } catch {}
            }

            let activeTicket = null;
            let activeReceipt = null;
            let ticketError = "";
            let activeAnchor = null;
            let preview = "";
            if (lastGm && (lastGm.text.includes("【待骰") || lastGm.text.includes("【封盘】"))) {
                const anchor = { text: lastGm.text, scope, index: lastGm.index };
                const isLatest = lastNonSystem?.index === lastGm.index;
                try {
                    const parsed = TwinD20.parse(lastGm.text);
                    if (isLatest || !ledgerInfo.settledIds.has(parsed.id)) {
                        activeTicket = parsed;
                        activeReceipt = TwinD20.ledger(scope, parsed);
                        activeAnchor = anchor;
                        preview = TwinD20.preview(parsed);
                    }
                } catch (error) {
                    if (isLatest || !ledgerInfo.settledIds.size || lastGm.index > (ledgerInfo.history[0]?.index ?? -1)) {
                        activeAnchor = anchor;
                        ticketError = errorText(error);
                    }
                }
            }

            let phase = "idle";
            let tradeReceipt = null;
            let pendingReceipt = null;
            let tradeChoiceNote = "";
            if (lastNonSystem?.isUser) {
                const userReceipt = TwinD20.parseReceipt(lastNonSystem.text);
                if (userReceipt) {
                    const trade = TwinD20Core.detectTradeChoice(lastNonSystem.text, userReceipt);
                    if (trade.pending) {
                        phase = "awaiting_trade";
                        tradeReceipt = userReceipt;
                    } else {
                        phase = "resolving_receipt";
                        pendingReceipt = userReceipt;
                        tradeChoiceNote = trade.note;
                    }
                } else if (confirmedTrade) {
                    phase = "resolving_receipt";
                    pendingReceipt = confirmedTrade.receipt;
                    tradeChoiceNote = confirmedTrade.note;
                } else if (activeTicket && !ledgerInfo.settledIds.has(activeTicket.id)) phase = "awaiting_roll";
                else if (ledgerInfo.combat.active) phase = "combat";
            } else if (activeTicket && !ledgerInfo.settledIds.has(activeTicket.id)) phase = "awaiting_roll";
            else if (ledgerInfo.combat.active) phase = "combat";

            const info = {
                scope, chatId, generating, active: activation.active, autoActive: activation.autoActive,
                hasRulebook: activation.hasRulebook, reason: activation.reason, chatMode: store.chatMode,
                worldMode: store.worldMode, world: worldInfo.resolved, detectedWorld: worldInfo.detected,
                phase, nextTicketId: ledgerInfo.nextTicketId, autoNextId: ledgerInfo.autoNextId,
                expectedTicketId: ledgerInfo.nextTicketId, reissuableId, clocks: ledgerInfo.clocks,
                history: ledgerInfo.history, combat: ledgerInfo.combat, panelStats, lastNonSystem,
                prevNonSystem, prevConfirmedTrade, lastGm, activeAnchor, ticket: activeTicket, receipt: activeReceipt,
                preview, error: ticketError, ticketError, tradeReceipt, pendingReceipt, tradeChoiceNote,
            };
            info.audit = TwinD20Core.auditLatestGm(info);
            info.promptText = TwinD20Core.buildPrompt(info, pendingCorrection);

            let state = phaseMeta[phase]?.label || "等待 GM 待骰单";
            if (!enabled) state = "已暂停";
            else if (!activation.active) state = "常规聊天（未激活）";
            else if (generating) state = activeTicket ? `生成中 · #${activeTicket.id}` : `生成中 · ${state}`;
            else if (ticketError) {
                const idMatch = /【待骰\s*#?(\d{1,7})】/.exec(lastGm?.text?.normalize("NFKC") || "");
                state = `待骰单错误${idMatch ? ` · #${idMatch[1]}` : ""}`;
            } else if (activeTicket) state = activeReceipt ? `已裁定 · #${activeTicket.id}` : `待裁定 · #${activeTicket.id}`;
            else if (phase === "awaiting_trade" && tradeReceipt) state = `差一点待选 · #${tradeReceipt.id}`;
            else if (phase === "resolving_receipt" && pendingReceipt) state = `待落地回执 · #${pendingReceipt.id}`;
            else if (phase === "combat") state = `战斗中 · 第${ledgerInfo.combat.round}轮`;
            else state = `主动监控 · 下一票 #${ledgerInfo.nextTicketId}`;
            info.state = state;
            return info;
        } catch (error) {
            return emptySnapshot("检测失败", { error: errorText(error), reason: "上下文读取异常" });
        }
    }

    function sameMessage(first, second) {
        const left = first?.activeAnchor;
        const right = second?.activeAnchor;
        return !left && !right ? true : Boolean(left && right && left.scope === right.scope && left.index === right.index && left.text === right.text);
    }

    function syncQuickDraftFromStats(info) {
        const stats = info.panelStats || {};
        const hasStats = Boolean((stats.attrs && Object.keys(stats.attrs).length) || stats.level > 1 || stats.location);
        if (!info.scope) return;
        if (quickDraft.lastSyncedScope === info.scope && (quickDraft.hasSyncedStats || !hasStats)) return;
        quickDraft.lastSyncedScope = info.scope;
        quickDraft.hasSyncedStats = hasStats;
        if (hasStats) {
            if (stats.attrs && Object.keys(stats.attrs).length) {
                const picked = stats.attrs[quickDraft.checkAttr] !== undefined ? quickDraft.checkAttr : Object.keys(stats.attrs)[0];
                quickDraft.checkAttr = picked;
                quickDraft.checkAttrValue = String(stats.attrs[picked]);
            }
            if (stats.level) quickDraft.checkLevel = String(stats.level);
            if (stats.location) {
                const placeOnly = stats.location.split("/")[0];
                quickDraft.eventLocation = sanitizeTokenName(placeOnly.split(/[-—]/).pop(), "旧航路");
            }
        }
    }

    function fillInputSafely(text, successHint) {
        const field = document.querySelector("#send_textarea");
        if (!field || field.disabled || field.readOnly || field.value.trim() || snapshot.generating) {
            actionMessage = "请等待生成结束并清空输入框，不会覆盖已有草稿。";
            renderViews();
            renderMessage();
            return false;
        }
        field.value = text;
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.focus();
        actionMessage = successHint || "已填入输入框，请核对后手动发送。";
        render();
        return true;
    }

    function triggerRegenerateWithCorrection(instruction, source) {
        try {
            const ctx = context();
            if (!snapshot.scope) return false;
            pendingCorrection = { scope: snapshot.scope, instruction, source };
            snapshot = inspect({ forceNotGenerating: true });
            syncExtensionPrompt(ctx, snapshot.promptText, true);
            if (typeof ctx.generate === "function") {
                if (source === "auto") autoRegenNotice = "已触发实验性自动重生成（1/1）";
                else actionMessage = "已挂载一次性纠偏并触发重新生成。";
                renderViews();
                renderMessage();
                Promise.resolve(ctx.generate("regenerate")).catch(error => {
                    actionMessage = `自动重生成失败：${errorText(error)}；请手动点击重新生成。`;
                    renderViews();
                    renderMessage();
                });
                return true;
            }
            actionMessage = "已挂载一次性纠偏指令，请手动点击酒馆的重新生成按钮。";
            renderViews();
            renderMessage();
            return false;
        } catch (error) {
            actionMessage = `挂载纠偏失败：${errorText(error)}`;
            renderViews();
            renderMessage();
            return false;
        }
    }

    function handleGenerationStarted() {
        if (disposed) return;
        try {
            const ctx = context();
            snapshot = inspect();
            syncExtensionPrompt(ctx, snapshot.promptText, true);
            renderViews();
            renderMessage();
        } catch {}
    }

    function handleGenerationEnded() {
        if (disposed) return;
        const hadCorrection = Boolean(pendingCorrection);
        const next = inspect({ forceNotGenerating: true });
        const prevSig = next.prevNonSystem ? `${next.prevNonSystem.index}:${next.prevNonSystem.text.slice(0, 64)}` : "none";
        const severe = next.audit.issues.some(item => item.code === "SELF_ROLL" || item.code === "LEAK_AFTER_SEAL");
        if (hadCorrection) {
            pendingCorrection = null;
            next.promptText = TwinD20Core.buildPrompt(next, null);
        }
        snapshot = next;
        try { syncExtensionPrompt(context(), snapshot.promptText, true); } catch {}
        if (!hadCorrection && globalSettings.autoRegenOnViolation && next.active && severe && next.lastGm) {
            const attemptKey = `${next.scope}|${next.lastGm.index}|${prevSig}`;
            if (!autoRegenTried.has(attemptKey)) {
                autoRegenTried.add(attemptKey);
                triggerRegenerateWithCorrection(TwinD20Core.buildCorrectionInstruction(next.audit, next.expectedTicketId), "auto");
                return;
            }
        }
        renderViews();
        renderMessage();
    }

    function buildQuickCheckTicketText(id) {
        const subject = sanitizeTokenName(quickDraft.checkSubject, "现场应对");
        const attr = TwinD20Core.attrs.includes(quickDraft.checkAttr) ? quickDraft.checkAttr : "敏";
        const rawAttr = Number(quickDraft.checkAttrValue);
        const attrVal = Math.max(0, Math.min(13, Number.isFinite(rawAttr) && quickDraft.checkAttrValue !== "" ? rawAttr : 5));
        const level = Math.max(1, Math.min(99, Number(quickDraft.checkLevel) || 1));
        const training = quickDraft.checkTraining === "生" ? "生" : "熟";
        const mod = Math.max(-2, Math.min(2, Number(quickDraft.checkMod) || 0));
        const mode = ["优", "平", "劣"].includes(quickDraft.checkMode) ? quickDraft.checkMode : "平";
        const dc = Math.max(5, Math.min(26, Number(quickDraft.checkDc) || 13));
        const clean = (value, fallback) => String(value || "").replace(/[|【】{}<>]/g, "").trim().slice(0, 80) || fallback;
        const stakes = [clean(quickDraft.checkWin, "达成预期目标"), clean(quickDraft.checkPrice, "支付额外代价"), clean(quickDraft.checkLoss, "行动受阻并改变局面")].join("|");
        return `【待骰 ${id}】\n检 ${subject} ${attr}${attrVal} ${level} ${training} ${mod} ${mode} ${dc}\n约 ${stakes}\n【封盘】`;
    }

    function runQuickTicket(kind) {
        try {
            const now = inspect();
            if (!enabled || !now.scope) {
                actionMessage = "请先打开聊天并启用裁判。";
                renderViews();
                return;
            }
            const field = document.querySelector("#send_textarea");
            if (!field || field.disabled || field.readOnly || field.value.trim() || now.generating) {
                actionMessage = "请等待生成结束并清空输入框，不会覆盖草稿。";
                renderViews();
                return;
            }
            const raw = kind === "event"
                ? `【待骰 ${now.nextTicketId}】\n事 ${sanitizeTokenName(quickDraft.eventLocation, "旧航路")} ${Math.max(1, Math.min(3, Number(quickDraft.eventRisk) || 2))}\n【封盘】`
                : buildQuickCheckTicketText(now.nextTicketId);
            const ticket = TwinD20.parse(raw);
            const receipt = TwinD20.ledger(now.scope, ticket, true);
            fillInputSafely(receipt, `已生成${kind === "event" ? "随机事件" : "手动检定"} #${ticket.id} 并填入输入框。`);
        } catch (error) {
            actionMessage = `快捷开单失败：${errorText(error)}`;
            renderViews();
        }
    }

    function adjustClock(clock, field, delta) {
        mutateChatStore(store => {
            if (clock.source === "manual") {
                const target = (store.manualClocks || []).find(item => item.subject === clock.subject);
                if (!target) return;
                if (field === "close") store.manualClocks = store.manualClocks.filter(item => item.subject !== clock.subject);
                else if (field === "progress") target.progress = Math.max(0, Math.min(target.goal, target.progress + delta));
                else if (field === "danger") target.danger = Math.max(0, Math.min(target.limit, target.danger + delta));
                return;
            }
            store.clockOverrides = store.clockOverrides || {};
            const current = store.clockOverrides[clock.subject] || { progress: clock.progress, danger: clock.danger, closed: false };
            if (field === "close") current.closed = true;
            else if (field === "progress") current.progress = Math.max(0, Math.min(clock.goal, clock.progress + delta));
            else if (field === "danger") current.danger = Math.max(0, Math.min(clock.limit, clock.danger + delta));
            store.clockOverrides[clock.subject] = current;
        });
    }

    function adjustCombatUnit(unitName, field, delta) {
        mutateChatStore(store => {
            const units = snapshot.combat.units.map(unit => ({ ...unit }));
            const target = units.find(unit => unit.name === unitName);
            if (!target) return;
            if (field === "hp") target.hp = Math.max(0, Math.min(target.max, target.hp + delta));
            if (field === "shield") target.shield = Math.max(0, Math.min(999, target.shield + delta));
            store.combatOverride = { active: true, round: snapshot.combat.round || 1, units, sourceReceiptId: snapshot.combat.sourceReceiptId || 0 };
        });
    }

    const viewHooks = {
        onToggleEnabled(val) { enabled = val; actionMessage = ""; saveGlobalConfig(); render(); },
        onSwitchTab(id) { activeTab = id; renderViews(); },
        onSetChatMode(val) { actionMessage = ""; mutateChatStore(store => { store.chatMode = val; }); },
        onSetWorldMode(val) { mutateChatStore(store => { store.worldMode = val; }); },
        onToggleAutoRegen(val) { globalSettings.autoRegenOnViolation = val; saveGlobalConfig(); renderViews(); },
        onTestRoll() {
            try { testMessage = `试掷 D20：${TwinD20.die(20)}（仅测试，不计入账本）`; }
            catch (error) { testMessage = `试掷失败：${errorText(error)}`; }
            renderViews();
        },
        onRecheck() { actionMessage = ""; autoRegenNotice = ""; render(); },
        onTogglePromptPreview() { showPromptPreview = !showPromptPreview; renderViews(); },
        onSetMinTicket(raw) {
            const parsed = Number(raw);
            if (!Number.isInteger(parsed) || parsed < 1) { actionMessage = "票号须为正整数。"; renderViews(); return; }
            mutateChatStore(store => { store.minNextId = parsed; });
        },
        onResetMinTicket() { mutateChatStore(store => { store.minNextId = 0; }); },
        onToggleAddClock() { showAddClockForm = !showAddClockForm; renderViews(); },
        onClockDraft(key, val) { addClockDraft[key] = val; },
        onAddClock() {
            const cleanName = sanitizeTokenName(addClockDraft.subject, "");
            if (!cleanName) { actionMessage = "请输入不含空格标点的时钟名称。"; renderViews(); return; }
            mutateChatStore(store => {
                store.manualClocks = (store.manualClocks || []).filter(item => item.subject !== cleanName);
                store.manualClocks.push({
                    subject: cleanName, progress: 0, goal: Number(addClockDraft.goal) || 6,
                    danger: 0, limit: Number(addClockDraft.limit) || 4,
                    win: addClockDraft.win, price: addClockDraft.price, loss: addClockDraft.loss,
                });
                if (store.clockOverrides?.[cleanName]) delete store.clockOverrides[cleanName];
            });
            addClockDraft.subject = "";
            showAddClockForm = false;
            renderViews();
        },
        onEndCombat() {
            mutateChatStore(store => {
                store.combatClosedAtId = snapshot.combat.sourceReceiptId || snapshot.nextTicketId;
                store.combatOverride = { active: false, round: 0, units: [], sourceReceiptId: snapshot.combat.sourceReceiptId || 0 };
            });
        },
        onAdjustClock: adjustClock,
        onAdjustUnit: adjustCombatUnit,
        onQuickDraft(key, val) { quickDraft[key] = val; renderViews(); },
        onQuickAttrChange(val) {
            quickDraft.checkAttr = val;
            const parsed = snapshot.panelStats?.attrs?.[val];
            if (parsed !== undefined) quickDraft.checkAttrValue = String(parsed);
            renderViews();
        },
        onRunQuickEvent() { runQuickTicket("event"); },
        onRunQuickCheck() { runQuickTicket("check"); },
    };

    function ensureStyle() {
        if (document.getElementById(styleId)) return;
        const style = el("style");
        style.id = styleId;
        style.textContent = TwinD20UI.styleText(widgetId);
        (document.head || document.documentElement).append(style);
    }

    function ensureSettings() {
        const container = document.getElementById("extensions_settings");
        if (!container || container.contains(document.getElementById(settingsId))) return;
        const drawer = el("div", "inline-drawer");
        drawer.id = settingsId;
        const header = el("div", "inline-drawer-toggle inline-drawer-header");
        header.append(el("b", "", "双界 D20 · 本地裁判"), el("div", "inline-drawer-icon fa-solid fa-circle-chevron-down down"));
        const content = el("div", "inline-drawer-content");
        settingsView = TwinD20UI.createView(version, viewHooks);
        content.append(settingsView.panel);
        drawer.append(header, content);
        container.append(drawer);
    }

    function ensureMenu() {
        const menu = document.getElementById("extensionsMenu");
        if (!menu) return;
        let container = menu.querySelector("#twin-d20-wand-container");
        if (!container) {
            container = el("div", "extension_container");
            container.id = "twin-d20-wand-container";
            menu.append(container);
            ownedMenuContainer = container;
        }
        if (container.querySelector(`#${menuId}`)) return;
        const item = el("div", "list-group-item flex-container flexGap5 interactable");
        item.id = menuId;
        item.tabIndex = 0;
        item.title = "打开双界 D20 主动裁判面板";
        item.append(el("div", "fa-solid fa-dice-d20 extensionsMenuExtensionButton"), el("span", "", "双界 D20 · 本地裁判"));
        item.addEventListener("click", openPopup);
        item.addEventListener("keydown", event => {
            if (event.key === "Enter" || event.key === " ") { event.preventDefault(); openPopup(); }
        });
        container.append(item);
    }

    function releasePopup(view) {
        if (menuView === view) menuView = undefined;
        popupOpen = false;
    }

    function openFallback(view) {
        const dialog = el("dialog", "twin-d20-dialog");
        const close = el("button", "menu_button", "关闭");
        close.type = "button";
        close.addEventListener("click", () => dialog.close());
        dialog.append(view.panel, close);
        dialog.addEventListener("close", () => {
            dialog.remove();
            if (fallbackDialog === dialog) fallbackDialog = undefined;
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
        const view = TwinD20UI.createView(version, viewHooks);
        view.panel.id = "twin-d20-popup-panel";
        menuView = view;
        renderViews();
        try {
            const ctx = context();
            if (typeof ctx.callGenericPopup === "function") {
                Promise.resolve(ctx.callGenericPopup(view.panel, ctx.POPUP_TYPE?.TEXT ?? 1, "", { okButton: "关闭", leftAlign: true })).then(
                    () => releasePopup(view),
                    error => { if (!disposed) { popupError = `酒馆弹窗失败：${errorText(error)}`; openFallback(view); } },
                );
                return;
            }
        } catch (error) {
            popupError = `酒馆弹窗失败：${errorText(error)}`;
        }
        openFallback(view);
    }

    function renderQuickView(view) {
        if (document.activeElement !== view.eventLocInput) view.eventLocInput.value = quickDraft.eventLocation;
        view.eventRiskSelect.value = quickDraft.eventRisk;
        if (document.activeElement !== view.checkNameInput) view.checkNameInput.value = quickDraft.checkSubject;
        view.checkAttrSelect.value = quickDraft.checkAttr;
        if (document.activeElement !== view.checkAttrValInput) view.checkAttrValInput.value = quickDraft.checkAttrValue;
        if (document.activeElement !== view.checkLevelInput) view.checkLevelInput.value = quickDraft.checkLevel;
        view.checkTrainSelect.value = quickDraft.checkTraining;
        view.checkModSelect.value = quickDraft.checkMod;
        view.checkModeSelect.value = quickDraft.checkMode;
        if (document.activeElement !== view.checkDcInput) view.checkDcInput.value = quickDraft.checkDc;
        if (document.activeElement !== view.checkWinInput) view.checkWinInput.value = quickDraft.checkWin;
        if (document.activeElement !== view.checkPriceInput) view.checkPriceInput.value = quickDraft.checkPrice;
        if (document.activeElement !== view.checkLossInput) view.checkLossInput.value = quickDraft.checkLoss;
        try {
            const ticket = TwinD20.parse(buildQuickCheckTicketText(snapshot.nextTicketId || 1));
            const lines = TwinD20.preview(ticket).split("\n");
            setText(view.checkPreview, `预计票号 #${ticket.id} · ${lines.slice(1, 4).join(" / ")}`);
        } catch (error) {
            setText(view.checkPreview, `参数待完善：${errorText(error)}`);
        }
        setText(view.quickFeedback, actionMessage);
    }

    function renderViews() {
        for (const view of [settingsView, menuView]) {
            if (!view) continue;
            view.checkbox.checked = enabled;
            view.expCheckbox.checked = Boolean(globalSettings.autoRegenOnViolation);
            for (const [id, btn] of Object.entries(view.tabButtons)) {
                btn.dataset.active = activeTab === id ? "1" : "0";
                view.panes[id].hidden = activeTab !== id;
            }
            setText(view.stateText, snapshot.state);
            view.stateRow.dataset.kind = !enabled || !snapshot.active ? "paused"
                : snapshot.error || snapshot.audit.status === "error" ? "error"
                : snapshot.receipt ? "done"
                : snapshot.ticket ? "ready"
                : phaseMeta[snapshot.phase]?.kind || "idle";
            if (!snapshot.active) { setText(view.auditBadge, "未注入"); view.auditBadge.dataset.level = "muted"; }
            else if (snapshot.audit.status === "error") { setText(view.auditBadge, `违规 ${snapshot.audit.issues.length}`); view.auditBadge.dataset.level = "error"; }
            else if (snapshot.audit.status === "warn") { setText(view.auditBadge, `提醒 ${snapshot.audit.issues.length}`); view.auditBadge.dataset.level = "warn"; }
            else { setText(view.auditBadge, "合规"); view.auditBadge.dataset.level = "ok"; }

            for (const [val, btn] of Object.entries(view.modeButtons)) btn.dataset.active = snapshot.chatMode === val ? "1" : "0";
            const worldLabel = { atalan: "阿塔兰", space: "星际", generic: "通用" }[snapshot.world] || "通用";
            setText(view.reasonText, `${snapshot.reason} · 当前生效世界：${worldLabel}`);
            view.worldSelect.value = snapshot.worldMode || "auto";
            setText(view.details, [settingError, popupError, snapshot.error, autoRegenNotice].filter(Boolean).join("\n"));
            setText(view.preview, snapshot.preview ? snapshot.preview.split("\n").slice(1).join("\n") : "");
            setText(view.hint, snapshot.ticket && enabled ? "请在最新 GM 消息下方点击掷骰按钮操作正式待骰单。" : "");
            setText(view.feedback, actionMessage);
            setText(view.testResult, testMessage);
            view.promptBox.hidden = !showPromptPreview;
            setText(view.promptToggleBtn, showPromptPreview ? "隐藏注入" : "注入预览");
            setText(view.promptBox, snapshot.promptText || "当前未注入提示词（常规聊天零干扰）。");

            if (activeTab === "ledger") TwinD20UI.renderLedger(view, snapshot, addClockDraft, showAddClockForm, viewHooks);
            if (activeTab === "quick") renderQuickView(view);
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
            const receipt = TwinD20.ledger(now.activeAnchor.scope, now.ticket, true);
            fillInputSafely(receipt, "已填入裁定回执，请核对后手动发送。");
        } catch (error) {
            actionMessage = errorText(error);
            renderViews();
            renderMessage();
        }
    }

    function pickTradeChoice(accept) {
        const receipt = snapshot.tradeReceipt;
        if (!receipt) return;
        const [win, price, loss] = receipt.ticket.stakes;
        const text = accept
            ? `【交易确认 #${receipt.id}】我选择接受代价「${price}」，换取「${win}」。请按此结算并恢复面板。`
            : `【交易确认 #${receipt.id}】我放弃支付代价，按失败结果「${loss}」结算。请按此推进并恢复面板。`;
        fillInputSafely(text, "已填入交易选择，请核对后手动发送。");
    }

    function renderMessage() {
        let box = document.getElementById(widgetId);
        const hasTicket = Boolean(enabled && snapshot.activeAnchor);
        const hasAudit = Boolean(snapshot.active && snapshot.audit.issues.length && snapshot.lastGm);
        const hasTrade = Boolean(snapshot.active && snapshot.phase === "awaiting_trade" && snapshot.tradeReceipt && snapshot.lastNonSystem);
        const targetIndex = hasTicket ? snapshot.activeAnchor.index
            : hasAudit ? snapshot.lastGm.index
            : hasTrade ? snapshot.lastNonSystem.index
            : null;
        const block = targetIndex !== null ? document.querySelector(`#chat .mes[mesid="${targetIndex}"] .mes_block`) : null;
        if (!block) { box?.remove(); return; }
        if (box && box.parentElement !== block) { box.remove(); box = null; }
        if (!box) { box = el("div"); box.id = widgetId; block.append(box); }
        box.replaceChildren();

        if (hasTicket) {
            box.append(el("div", "twin-d20-message-info", snapshot.error ? `双界 D20 · 未掷骰：${snapshot.error}` : `双界 D20 · ${snapshot.preview}`));
            if (snapshot.ticket) {
                const row = el("div", "twin-d20-msg-actions");
                const btn = el("button", "menu_button twin-d20-message-button", snapshot.generating ? "请等待生成结束" : snapshot.receipt ? "取回原裁定" : "封盘掷骰并填入输入框");
                btn.type = "button";
                btn.disabled = Boolean(snapshot.generating);
                btn.addEventListener("click", adjudicate);
                row.append(btn);
                box.append(row);
            }
        }
        if (hasTrade) {
            const [win, price, loss] = snapshot.tradeReceipt.ticket.stakes;
            const tradeBox = el("div", "twin-d20-trade-box");
            tradeBox.append(el("div", "", `双界 D20 · #${snapshot.tradeReceipt.id} 差一点：支付「${price}」可换取「${win}」，否则按「${loss}」结算。`));
            const row = el("div", "twin-d20-msg-actions");
            const acceptBtn = el("button", "menu_button", "接受代价达成");
            const declineBtn = el("button", "menu_button", "放弃代价按失败");
            acceptBtn.type = declineBtn.type = "button";
            acceptBtn.addEventListener("click", () => pickTradeChoice(true));
            declineBtn.addEventListener("click", () => pickTradeChoice(false));
            row.append(acceptBtn, declineBtn);
            tradeBox.append(row);
            box.append(tradeBox);
        }
        if (hasAudit) {
            const auditBox = el("div", "twin-d20-audit-box");
            auditBox.dataset.level = snapshot.audit.status;
            auditBox.append(el("div", "", `双界 D20 · 合规审计发现问题：\n${snapshot.audit.issues.map(i => `• ${i.title}：${i.detail}`).join("\n")}`));
            if (autoRegenNotice) auditBox.append(el("div", "", autoRegenNotice));
            const row = el("div", "twin-d20-msg-actions");
            const fillBtn = el("button", "menu_button", "填入纠偏指令");
            const regenBtn = el("button", "menu_button", "挂载纠偏并重生成");
            fillBtn.type = regenBtn.type = "button";
            fillBtn.addEventListener("click", () => fillInputSafely(TwinD20Core.buildCorrectionInstruction(snapshot.audit, snapshot.expectedTicketId), "已填入纠偏指令，请核对后发送。"));
            regenBtn.addEventListener("click", () => triggerRegenerateWithCorrection(TwinD20Core.buildCorrectionInstruction(snapshot.audit, snapshot.expectedTicketId), "manual"));
            row.append(fillBtn, regenBtn);
            auditBox.append(row);
            box.append(auditBox);
        }
        if (actionMessage) box.append(el("div", "twin-d20-message-status", actionMessage));
    }

    function subscribe(ctx) {
        if (!ctx?.eventSource?.on || !ctx.eventTypes || eventSource === ctx.eventSource) return;
        for (const [type, handler] of subscriptions) eventSource?.removeListener?.(type, handler);
        subscriptions.length = 0;
        eventSource = ctx.eventSource;
        const bind = (name, handler) => {
            const type = ctx.eventTypes[name];
            if (type) { eventSource.on(type, handler); subscriptions.push([type, handler]); }
        };
        bind("GENERATION_STARTED", handleGenerationStarted);
        bind("GENERATION_ENDED", handleGenerationEnded);
        for (const name of ["APP_READY", "CHAT_CHANGED", "CHARACTER_MESSAGE_RENDERED", "USER_MESSAGE_RENDERED", "MESSAGE_SWIPED", "MESSAGE_UPDATED", "MESSAGE_EDITED", "MESSAGE_DELETED", "GENERATION_STOPPED"]) {
            bind(name, () => {
                if (name === "CHAT_CHANGED") { autoRegenNotice = ""; pendingCorrection = null; lastInjectedPrompt = null; }
                refresh();
            });
        }
    }

    function render() {
        if (disposed) return;
        ensureStyle();
        ensureSettings();
        ensureMenu();
        let ctx = null;
        try { ctx = context(); subscribe(ctx); } catch {}
        const next = inspect();
        if (!sameMessage(snapshot, next)) actionMessage = "";
        snapshot = next;
        syncQuickDraftFromStats(snapshot);
        if (ctx) syncExtensionPrompt(ctx, snapshot.promptText);
        renderViews();
        renderMessage();
    }

    function refresh() {
        if (!disposed && !timer) timer = setTimeout(() => { timer = null; render(); }, 120);
    }

    const observer = new MutationObserver(() => {
        const settings = document.getElementById("extensions_settings");
        const menu = document.getElementById("extensionsMenu");
        const targetIdx = enabled && snapshot.activeAnchor ? snapshot.activeAnchor.index
            : snapshot.active && snapshot.audit.issues.length && snapshot.lastGm ? snapshot.lastGm.index
            : snapshot.active && snapshot.phase === "awaiting_trade" && snapshot.lastNonSystem ? snapshot.lastNonSystem.index
            : null;
        const block = targetIdx !== null ? document.querySelector(`#chat .mes[mesid="${targetIdx}"] .mes_block`) : null;
        if ((settings && !settings.contains(document.getElementById(settingsId)))
            || (menu && !menu.contains(document.getElementById(menuId)))
            || (block && !block.contains(document.getElementById(widgetId)))) refresh();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    const onStorage = event => {
        if (event.key === settingKey || event.key === settingsJsonKey || event.key === null) loadGlobalConfig();
        if (event.key === null || event.key === settingKey || event.key === settingsJsonKey || event.key.startsWith("twin-d20:")) refresh();
    };
    globalThis.addEventListener("storage", onStorage);
    globalThis[controllerKey] = {
        dispose() {
            disposed = true;
            clearTimeout(timer);
            clearTimeout(saveMetaTimer);
            observer.disconnect();
            globalThis.removeEventListener("storage", onStorage);
            for (const [type, handler] of subscriptions) eventSource?.removeListener?.(type, handler);
            try { syncExtensionPrompt(context(), "", true); } catch {}
            fallbackDialog?.remove();
            for (const id of [widgetId, settingsId, menuId, styleId]) document.getElementById(id)?.remove();
            if (ownedMenuContainer && !ownedMenuContainer.children.length) ownedMenuContainer.remove();
        },
        getSnapshot: () => snapshot,
    };
    render();
})();
