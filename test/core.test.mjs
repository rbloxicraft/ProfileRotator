// Tests de la partie "pure" du plugin (sans Discord). Lancer : node --test --test-timeout=20000 test/core.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const Plugin = require(path.join(here, "..", "ProfileRotator.plugin.js"));
const Core = Plugin.Core;

// --- Réimplémentation exacte de YABDP4Nitro 7.0.11 pour vérifier la compatibilité
const yabdpEncode = t => [...t].some(x => 917504 < x.codePointAt(0) && x.codePointAt(0) < 917631) ? undefined
    : [...t].map(x => 0 < x.codePointAt(0) && x.codePointAt(0) < 127 ? String.fromCodePoint(x.codePointAt(0) + 917504) : x).join("");
const yabdpReveal = t => [...t].some(x => 917504 < x.codePointAt(0) && x.codePointAt(0) < 917631)
    ? [...t].map(x => 917504 < x.codePointAt(0) && x.codePointAt(0) < 917631 ? String.fromCodePoint(x.codePointAt(0) - 917504) : x).join("") : undefined;
const YABDP_BANNER = /B\{[^}]*?\}/;
const YABDP_COLORS = /\[#([a-fA-F0-9]+),#([a-fA-F0-9]+)\]/;
const YABDP_PFP = /P\{[^}]*?\}/;
// --- Décodeur Vencord FakeProfileThemes (relie tous les caractères tag)
const vencordDecode = bio => {
    let ascii = "";
    for (const ch of bio) { const cp = ch.codePointAt(0); if (cp >= 0xe0000 && cp <= 0xe007f) ascii += String.fromCodePoint(cp - 0xe0000); }
    const m = ascii.match(/\[#([a-fA-F0-9]{1,6}),#([a-fA-F0-9]{1,6})/);
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16)] : null;
};

test("3y3 : encodeur identique à YABDP, décodeur identique (reveal)", () => {
    for (const s of ["[#1a2b3c,#fedcba]", "B{AbC1234}", "P{Zz9Yy8X}", "hello world !"]) {
        assert.equal(Core.encode3y3(s), yabdpEncode(s));
        assert.equal(yabdpReveal(Core.encode3y3(s)), s);
        assert.equal(Core.decode3y3(Core.encode3y3(s)), s);
    }
    assert.equal(Core.encode3y3(""), "");
    const enc = Core.encode3y3("[#1a2b3c,#fedcba]");
    assert.equal(enc.length, 34, "17 caractères → 17 paires de surrogates (invisible)");
    for (const ch of enc) assert.ok(Core.isTag(ch.codePointAt(0)), "doit être invisible");
});

test("bio : YABDP lit les couleurs et la bannière, Vencord lit les couleurs", () => {
    const bio = Core.buildBio("Salut, moi c'est Rob !", { colors: ["#1a2b3c", "#fedcba"], bannerHash: "AbC1234" });
    const revealed = yabdpReveal(bio);
    const bannerMatch = revealed.match(YABDP_BANNER)?.[0];
    assert.equal(bannerMatch, "B{AbC1234}");
    assert.equal(bannerMatch.slice(2, -1), "AbC1234"); // hash utilisé par getBannerUrl
    const colors = revealed.match(YABDP_COLORS);
    assert.deepEqual(colors.slice(1).map(x => parseInt(x, 16)), [0x1a2b3c, 0xfedcba]);
    assert.deepEqual(vencordDecode(bio), [0x1a2b3c, 0xfedcba]);
    assert.ok(bio.startsWith("Salut, moi c'est Rob ! "), "texte conservé");
});

test("bio : idempotent (pas de doublons quand on réapplique), remplace les anciennes valeurs", () => {
    const b1 = Core.buildBio("Ma bio", { colors: ["#111111", "#222222"], bannerHash: "aaaaaaa" });
    const b2 = Core.buildBio(b1, { colors: ["#333333", "#444444"], bannerHash: "bbbbbbb" });
    const r = yabdpReveal(b2);
    assert.equal((r.match(/\[#/g) || []).length, 1);
    assert.equal(r.match(YABDP_BANNER)?.[0], "B{bbbbbbb}");
    assert.deepEqual(vencordDecode(b2), [0x333333, 0x444444]);
    assert.equal(Core.stripPayloads(b2, ["colors", "banner"]), "Ma bio");
    // Couleurs : null retire ; bannière omise = conservée
    const b3 = Core.buildBio(b2, { colors: ["#333333", "#444444"], bannerHash: null });
    assert.equal(yabdpReveal(b3).match(YABDP_BANNER), null);
    assert.deepEqual(vencordDecode(b3), [0x333333, 0x444444]);
    // Sans rien : bio propre
    assert.equal(Core.buildBio(b2, { colors: null, bannerHash: null }), "Ma bio");
    // Payload seul en fin de chaîne (bio vide au départ)
    const b4 = Core.buildBio("", { bannerHash: "ccccccc" });
    assert.equal(Core.buildBio(b4, { bannerHash: "ddddddd" }), Core.encode3y3("B{ddddddd}"));
});

test("bio : sémantique « keep » (une piste peut modifier la bio sans toucher à l'autre)", () => {
    const both = Core.buildBio("Ma bio", { colors: ["#111111", "#222222"], bannerHash: "aaaaaaa" });
    assert.equal(Core.buildBio(both), both);                      // rien de précisé → rien de changé
    assert.equal(Core.buildBio(both, {}), both);
    // la piste bannière change la bannière et garde les couleurs
    const b = Core.buildBio(both, { colors: "keep", bannerHash: "zzzz999" });
    const rb = yabdpReveal(b);
    assert.equal(rb.match(YABDP_BANNER)?.[0], "B{zzzz999}");
    assert.deepEqual(vencordDecode(b), [0x111111, 0x222222]);
    // la piste pp change les couleurs et garde la bannière
    const p = Core.buildBio(b, { colors: { primary: "#abcdef", accent: "#123456" }, bannerHash: "keep" });
    assert.equal(yabdpReveal(p).match(YABDP_BANNER)?.[0], "B{zzzz999}");
    assert.deepEqual(vencordDecode(p), [0xabcdef, 0x123456]);
    assert.deepEqual(Core.existingColors(both), ["#111111", "#222222"]);
    assert.equal(Core.existingBannerHash(both), "aaaaaaa");
    assert.equal(Core.existingColors("bio sans rien"), null);
    assert.equal(Core.existingBannerHash("bio sans rien"), null);
    assert.equal((yabdpReveal(p).match(/B\{/g) || []).length, 1);
    assert.equal((yabdpReveal(p).match(/\[#/g) || []).length, 1);
});

test("bio : préserve les données des autres plugins et le texte littéral", () => {
    const other = Core.encode3y3("/a123456") + " " + Core.encode3y3("fx789"); // déco + effet (YABDP)
    const bio = "Bio avec un faux P{abc1234} littéral et [ #111111,#222222 ] écrit noir sur blanc. " + other;
    const out = Core.buildBio(bio, { colors: ["#abcdef", "#123456"], bannerHash: "AbC1234" });
    assert.ok(out.includes(other), "payloads des autres plugins conservés");
    assert.ok(out.includes("P{abc1234}"), "texte littéral conservé");
    assert.ok(out.includes("[ #111111,#222222 ]"), "faux payload littéral conservé");
    assert.ok(!out.includes(Core.encode3y3("P{")), "aucune pp 3y3 ajoutée dans la bio");
    const again = Core.buildBio(out, { colors: ["#abcdef", "#123456"], bannerHash: "AbC1234" });
    assert.equal((yabdpReveal(again).match(/\[#/g) || []).length, 1);
    assert.ok(again.includes(other));
    // Le texte utilisateur se terminant par des espaces : un seul espace avant le payload
    assert.ok(!Core.decode3y3(again).includes("blanc.  "), "pas d'espace double");
});

test("bio : cas limites (vide, null)", () => {
    assert.equal(Core.buildBio(null, {}), "");
    assert.equal(Core.buildBio("", { colors: ["#010203", "#040506"] }), Core.encode3y3("[#010203,#040506]"));
    assert.equal(Core.buildBio(undefined, { bannerHash: "aaaaaaa" }), Core.encode3y3("B{aaaaaaa}"));
    assert.equal(Core.stripPayloads(null, ["colors"]), "");
    // payload au début suivi de texte : seul le payload est retiré
    assert.equal(Core.stripPayloads(Core.encode3y3("[#111111,#222222]") + " fin", ["colors"]).trim(), "fin");
});

test("bio : couleurs acceptées en tableau ou en objet {primary, accent}, jamais de [undefined…]", () => {
    // Régression : la rotation passait l'objet {primary, accent} → bio "[undefined,undefined]"
    const obj = Core.buildBio("Ma bio", { colors: { primary: "#112233", accent: "#AABBCC", palette: ["#000000"] } });
    assert.equal(yabdpReveal(obj).match(YABDP_COLORS)?.[0], "[#112233,#aabbcc]");
    assert.deepEqual(Core.colorPair({ primary: "#112233", accent: "#AABBCC" }), ["#112233", "#aabbcc"]);
    assert.deepEqual(Core.colorPair(["#112233", "#aabbcc"]), ["#112233", "#aabbcc"]);
    // formes invalides → aucune couleur écrite (et surtout pas "[undefined,undefined]")
    for (const bad of [undefined, null, {}, { primary: "#112233" }, { primary: undefined, accent: undefined }, ["#12345", "#abcdef"], ["red", "blue"], 42]) {
        const b = Core.buildBio("Ma bio", { colors: bad });
        assert.equal(b, "Ma bio", `couleurs invalides acceptées : ${JSON.stringify(bad)}`);
        assert.equal(Core.colorPair(bad), null);
    }
    assert.equal(Core.buildBio("Ma bio", { colors: { primary: "#112233", accent: "#AABBCC" } }), Core.buildBio("Ma bio", { colors: ["#112233", "#aabbcc"] }));
    // hash de bannière / pp invalide → ignoré
    assert.equal(Core.buildBio("Ma bio", { bannerHash: "https://i.imgur.com/x.png" }), "Ma bio");
    assert.equal(Core.buildBio("Ma bio", { bannerHash: "" }), "Ma bio");
    assert.equal(Core.buildStatusText("statut", "a b c"), "statut");
    assert.equal(Core.buildStatusText("statut", "AbC1234"), "statut " + Core.encode3y3("P{AbC1234}"));
});

test("statut : ajoute / remplace / retire la pp 3y3", () => {
    const s1 = Core.buildStatusText("En ligne 🎮", "AbC1234");
    assert.ok(s1.startsWith("En ligne 🎮 "));
    assert.equal(yabdpReveal(s1).match(YABDP_PFP)?.[0], "P{AbC1234}");
    const s2 = Core.buildStatusText(s1, "Zz9Yy8X");
    assert.equal((yabdpReveal(s2).match(/P\{/g) || []).length, 1);
    assert.equal(yabdpReveal(s2).match(YABDP_PFP)?.[0], "P{Zz9Yy8X}");
    assert.equal(Core.buildStatusText(s2, null), "En ligne 🎮");
    assert.equal(Core.buildStatusText(null, "AbC1234"), Core.encode3y3("P{AbC1234}"));
    assert.equal(Core.buildStatusText("", ""), "");
});

test("planification : créneaux autour de minuit", () => {
    const d = (y, mo, da, h, mi) => new Date(y, mo, da, h, mi, 0, 0).getTime();
    // rotation à 00:00 : le créneau du 1er décembre dure de 00:00 à 23:59:59
    assert.equal(Core.slotKey(d(2026, 11, 1, 0, 0), 0), "2026-12-01");
    assert.equal(Core.slotKey(d(2026, 11, 1, 23, 59), 0), "2026-12-01");
    assert.equal(Core.slotKey(d(2026, 11, 2, 0, 0), 0), "2026-12-02");
    assert.equal(Core.slotKey(d(2026, 11, 2, 0, 1), 0), "2026-12-02");
    assert.equal(Core.slotKey(d(2026, 11, 2, 18, 30), 0), "2026-12-02");
    assert.equal(Core.slotKey(d(2026, 0, 5, 3, 0), 0), "2026-01-05"); // zéros non significatifs
    // heure personnalisée 09:00 : avant 9h on est encore dans le créneau de la veille
    assert.equal(Core.slotKey(d(2026, 11, 2, 8, 59), 9 * 60), "2026-12-01");
    assert.equal(Core.slotKey(d(2026, 11, 2, 9, 0), 9 * 60), "2026-12-02");
    assert.equal(Core.parseHHMM("00:00"), 0);
    assert.equal(Core.parseHHMM("9:30"), 570);
    assert.equal(Core.parseHHMM("n'importe quoi"), 0);
    assert.equal(Core.parseHHMM(undefined), 0);
    assert.equal(Core.msUntilNextSlot(d(2026, 11, 1, 23, 0), 0), 60 * 60000);
    assert.equal(Core.msUntilNextSlot(d(2026, 11, 1, 12, 0), 0), 12 * 3600000);
    assert.equal(Core.msUntilNextSlot(d(2026, 11, 1, 12, 0), 9 * 60), 21 * 3600000);
});

test("planification : index suivant (séquentiel bouclé, aléatoire sans répétition)", () => {
    assert.equal(Core.pickNextIndex(null, 3, "sequential"), 0);
    assert.equal(Core.pickNextIndex(0, 3, "sequential"), 1);
    assert.equal(Core.pickNextIndex(2, 3, "sequential"), 0);
    assert.equal(Core.pickNextIndex(0, 0, "sequential"), -1);
    // RNG déterministe mais qui avance (test reproductible sans boucler)
    let seed = 7;
    const rng = () => { seed = (seed * 48271) % 2147483647; return (seed % 1000) / 1000; };
    for (let last = 0; last < 3; last++) for (let k = 0; k < 50; k++) {
        const i = Core.pickNextIndex(last, 3, "random", rng);
        assert.notEqual(i, last);
        assert.ok(i >= 0 && i < 3);
    }
    // Garde-fou : un RNG bloqué sur le même index ne fait pas boucler à l'infini
    assert.equal(Core.pickNextIndex(1, 3, "random", () => 0.5), 2);
    assert.equal(Core.pickNextIndex(0, 1, "random"), 0);
});

test("créneaux numériques : numéros de jour, début de créneau, heure d'été/hiver", () => {
    const d = (y, mo, da, h, mi) => new Date(y, mo, da, h, mi, 0, 0).getTime();
    const s0 = Core.slotNumber(d(2026, 11, 3, 0, 0), 0);
    assert.equal(Core.slotNumber(d(2026, 11, 2, 23, 59), 0), s0 - 1);
    assert.equal(Core.slotNumber(d(2026, 11, 3, 18, 30), 0), s0);
    assert.equal(Core.slotNumber(d(2026, 11, 4, 0, 0), 0), s0 + 1);
    assert.equal(Core.slotNumber(d(2026, 11, 4, 0, 0), 9 * 60), s0); // rotation à 9h : encore le créneau du 3
    assert.equal(Core.slotNumber(d(2026, 11, 4, 9, 0), 9 * 60), s0 + 1);
    assert.equal(Core.dayNumber(new Date(d(2026, 11, 3, 5, 0))), s0);
    // début de créneau → date locale correcte, inverse de slotNumber
    for (const [slot, minutes, expected] of [[s0, 0, d(2026, 11, 3, 0, 0)], [s0 + 1, 0, d(2026, 11, 4, 0, 0)], [s0, 9 * 60, d(2026, 11, 3, 9, 0)], [s0 - 1, 570, d(2026, 11, 2, 9, 30)]]) {
        assert.equal(Core.slotStart(slot, minutes).getTime(), expected);
        assert.equal(Core.slotNumber(Core.slotStart(slot, minutes).getTime(), minutes), slot);
        assert.equal(Core.slotNumber(Core.slotStart(slot, minutes).getTime() - 1, minutes), slot - 1);
    }
    // le 1er janvier 2026 et le 1er mars : 59 jours (2026 n'est pas bissextile)
    assert.equal(Core.slotNumber(d(2026, 2, 1, 12, 0), 0) - Core.slotNumber(d(2026, 0, 1, 12, 0), 0), 59);
    assert.equal(Core.slotKey(d(2026, 11, 1, 23, 59), 0), "2026-12-01");
    assert.equal(Core.msUntilNextSlot(d(2026, 11, 1, 23, 0), 0), 3600000);
    assert.equal(typeof Core.formatDateTime(new Date()), "string");
});

test("planning : durée par élément (pp1 3 jours, pp2 1 jour, pp3 2 jours)", () => {
    const durs = [3, 1, 2];
    const S = 1000; // créneau de départ (le jour où pp1 devient active)
    // rien d'actif → première entrée maintenant
    assert.deepEqual(Core.walkSchedule(durs, { activeIndex: null, activeSinceSlot: null }, S + 5), { index: 0, sinceSlot: S + 5, changed: true });
    // dans la durée de pp1 : rien ne bouge, même plusieurs jours plus tard
    for (const delta of [0, 1, 2]) {
        assert.deepEqual(Core.walkSchedule(durs, { activeIndex: 0, activeSinceSlot: S }, S + delta), { index: 0, sinceSlot: S, changed: false });
    }
    // pp2 prend le relais au créneau S+3, pour 1 jour
    assert.deepEqual(Core.walkSchedule(durs, { activeIndex: 0, activeSinceSlot: S }, S + 3), { index: 1, sinceSlot: S + 3, changed: true });
    assert.deepEqual(Core.walkSchedule(durs, { activeIndex: 1, activeSinceSlot: S + 3 }, S + 3), { index: 1, sinceSlot: S + 3, changed: false });
    // pp3 au créneau S+4, pendant 2 jours
    assert.deepEqual(Core.walkSchedule(durs, { activeIndex: 1, activeSinceSlot: S + 3 }, S + 4), { index: 2, sinceSlot: S + 4, changed: true });
    assert.deepEqual(Core.walkSchedule(durs, { activeIndex: 2, activeSinceSlot: S + 4 }, S + 5), { index: 2, sinceSlot: S + 4, changed: false });
    // retour de pp1 au créneau S+6
    assert.deepEqual(Core.walkSchedule(durs, { activeIndex: 2, activeSinceSlot: S + 4 }, S + 6), { index: 0, sinceSlot: S + 6, changed: true });
    // Discord fermé 10 jours : on saute directement à l'élément du calendrier d'aujourd'hui (S+10 → pp3, commencée en S+10)
    assert.deepEqual(Core.walkSchedule(durs, { activeIndex: 0, activeSinceSlot: S }, S + 10), { index: 2, sinceSlot: S + 10, changed: true });
    // ... et si on revient pendant une nouvelle période de la MÊME pp : rien à réappliquer (pas de changement de pp inutile),
    //     mais la date de début de période suit le calendrier
    assert.deepEqual(Core.walkSchedule(durs, { activeIndex: 0, activeSinceSlot: S }, S + 6), { index: 0, sinceSlot: S + 6, changed: false });
    assert.deepEqual(Core.walkSchedule(durs, { activeIndex: 0, activeSinceSlot: S }, S + 12), { index: 0, sinceSlot: S + 12, changed: false });
    // horloge qui recule / durée non écoulée
    assert.deepEqual(Core.walkSchedule(durs, { activeIndex: 1, activeSinceSlot: S + 3 }, S + 2), { index: 1, sinceSlot: S + 3, changed: false });
});

test("planning : cas particuliers (entrée unique, durées manquantes, index périmé, aléatoire)", () => {
    const S = 500;
    // une seule pp : elle ne « change » jamais, sa date de début suit simplement le calendrier
    assert.deepEqual(Core.walkSchedule([2], { activeIndex: 0, activeSinceSlot: S }, S + 7), { index: 0, sinceSlot: S + 6, changed: false });
    assert.deepEqual(Core.walkSchedule([2], { activeIndex: null, activeSinceSlot: null }, S), { index: 0, sinceSlot: S, changed: true });
    // durées manquantes / absurdes → 1 jour
    assert.deepEqual(Core.walkSchedule([undefined, 0, -4], { activeIndex: 0, activeSinceSlot: S }, S + 1), { index: 1, sinceSlot: S + 1, changed: true });
    assert.deepEqual(Core.walkSchedule([2.9, 1], { activeIndex: 0, activeSinceSlot: S }, S + 1), { index: 0, sinceSlot: S, changed: false });
    // index hors liste (entrée supprimée) → repart du premier
    assert.deepEqual(Core.walkSchedule([1, 1], { activeIndex: 5, activeSinceSlot: S }, S), { index: 0, sinceSlot: S, changed: true });
    // liste vide
    assert.equal(Core.walkSchedule([], { activeIndex: null, activeSinceSlot: null }, S), null);
    // aléatoire : autre élément, actif dès maintenant, sans parcourir le calendrier
    const r = Core.walkSchedule([3, 1, 2], { activeIndex: 0, activeSinceSlot: S }, S + 10, "random", () => 0.9);
    assert.deepEqual(r, { index: 2, sinceSlot: S + 10, changed: true });
    assert.deepEqual(Core.walkSchedule([3, 1], { activeIndex: 0, activeSinceSlot: S }, S + 3, "random"), { index: 1, sinceSlot: S + 3, changed: true });
    assert.deepEqual(Core.walkSchedule([3, 1], { activeIndex: 0, activeSinceSlot: S }, S, "random", () => 0.99), { index: 0, sinceSlot: S, changed: false });
});

test("trackSlots : l'instant réel mémorisé est relu avec l'heure de rotation actuelle (rattrapage après un changement d'heure)", () => {
    const d = (y, mo, da, h, mi) => new Date(y, mo, da, h, mi, 0, 0).getTime();
    const ms = d(2026, 11, 3, 18, 37);                       // prise de service à 18:37
    const S = Core.slotNumber(d(2026, 11, 3, 12, 0), 0);      // jour du 3 décembre
    assert.deepEqual(Core.trackSlots({ activeIndex: 5, activeSinceMs: ms }, 0), { activeIndex: 5, activeSinceSlot: S });                 // réglage 00:00 → créneau du jour
    assert.deepEqual(Core.trackSlots({ activeIndex: 5, activeSinceMs: ms }, 18 * 60 + 39), { activeIndex: 5, activeSinceSlot: S - 1 }); // réglage 18:39 → 18:37 est avant la limite : créneau de la veille
    assert.deepEqual(Core.trackSlots({ activeIndex: 5, activeSinceMs: d(2026, 11, 3, 18, 39) }, 18 * 60 + 39), { activeIndex: 5, activeSinceSlot: S }); // pile à l'heure → nouveau créneau
    assert.deepEqual(Core.trackSlots({ activeIndex: null, activeSinceMs: ms }, 0), { activeIndex: null, activeSinceSlot: null });
    assert.deepEqual(Core.trackSlots({ activeIndex: 2, activeSinceMs: null }, 0), { activeIndex: 2, activeSinceSlot: null });
    assert.deepEqual(Core.trackSlots(undefined, 0), { activeIndex: null, activeSinceSlot: null });
    // le scénario vécu : pp prise à 18:37, heure réglée à 18:39 après coup → changement dû (rattrapage immédiat)
    const st = { activeIndex: 0, activeSinceMs: ms };
    assert.equal(Core.walkSchedule([1, 1], Core.trackSlots(st, 18 * 60 + 39), Core.slotNumber(d(2026, 11, 3, 18, 40), 18 * 60 + 39), "sequential").changed, true);
    // pas de changement si l'heure réglée est encore à venir, puis changement pile à cette heure
    assert.equal(Core.walkSchedule([1, 1], Core.trackSlots(st, 18 * 60 + 45), Core.slotNumber(d(2026, 11, 3, 18, 44, 59), 18 * 60 + 45), "sequential").changed, false);
    assert.equal(Core.walkSchedule([1, 1], Core.trackSlots(st, 18 * 60 + 45), Core.slotNumber(d(2026, 11, 3, 18, 45), 18 * 60 + 45), "sequential").changed, true);
});

test("liens Imgur : publications et albums résolus via la page publique", () => {
    // lien de publication (« New post » → Copier le lien) : ce n'est PAS l'identifiant de l'image
    assert.equal(Core.imgurHashFromUrl("https://imgur.com/a/R4dvMfB"), null, "un album n'a pas de hash direct");
    assert.equal(Core.imgurPageUrl("https://imgur.com/a/R4dvMfB"), "https://imgur.com/a/R4dvMfB");
    assert.equal(Core.imgurPageUrl("  https://imgur.com/gallery/R4dvMfB?utm=x  "), "https://imgur.com/a/R4dvMfB");
    assert.equal(Core.imgurPageUrl("https://imgur.com/t/topic/R4dvMfB"), "https://imgur.com/a/R4dvMfB");
    assert.equal(Core.imgurPageUrl("https://i.imgur.com/AbC1234.png"), null, "un lien direct n'est pas une page à résoudre");
    assert.equal(Core.imgurPageUrl("https://example.com/a/R4dvMfB"), null);
    assert.equal(Core.imgurPageUrl("AbC1234"), null);
    // la vraie page de la publication (extrait, ordre réel) : og:image est une couverture (?fb, id tronqué), twitter:image est l'image (8 caractères ici)
    const html = '<meta name="twitter:image" data-react-helmet="true" content="https://i.imgur.com/XCn5CK3h.jpg"><meta property="og:image:width" content="600"><meta property="og:image" data-react-helmet="true" content="https://i.imgur.com/XCn5CK3.png?fb">';
    assert.equal(Core.imgurHashFromHtml(html), "XCn5CK3h");
    // la couverture (?) avant l'image : toujours l'image, jamais la couverture
    assert.equal(Core.imgurHashFromHtml('<meta property="og:image" content="https://i.imgur.com/XCn5CK.png?fb"><meta name="twitter:image" content="https://i.imgur.com/XCn5CK3h.jpg">'), "XCn5CK3h");
    // attributs dans l'autre ordre, et sans twitter:image → og:image
    assert.equal(Core.imgurHashFromHtml('<meta content="https://i.imgur.com/AbC1234.png" property="og:image">'), "AbC1234");
    // sans meta : première image, en ignorant la couverture
    assert.equal(Core.imgurHashFromHtml('<img src="https://i.imgur.com/XCn5CK.png?fb"><a href="https://i.imgur.com/Zz9Yy8X.gifv">x</a>'), "Zz9Yy8X");
    assert.equal(Core.imgurHashFromHtml("<html>rien</html>"), null);
    assert.equal(Core.imgurHashFromHtml(null), null);
});

test("recadrage : région visible pour une pp (cercle) et une bannière (bandeau 2,5:1)", () => {
    // pp : image 1000×600 → carré de 600 au centre par défaut
    let r = Core.cropRegion(1000, 600, "avatar");
    assert.deepEqual([r.sx, r.sy, r.sw, r.sh, r.maxX, r.maxY], [200, 0, 600, 600, 400, 0]);
    // zoom ×2 → carré de 300 ; décalage vers la droite (offX = 1) → collage au bord droit
    r = Core.cropRegion(1000, 600, "avatar", 2, 1, 0.5);
    assert.deepEqual([r.sx, r.sy, r.sw, r.sh], [700, 150, 300, 300]);
    // une image plus haute que large : le carré suit la largeur, déplacement vertical
    r = Core.cropRegion(480, 650, "avatar", 1, 0.5, 0);
    assert.deepEqual([r.sx, r.sy, r.sw, r.sh, r.maxY], [0, 0, 480, 480, 170]);
    r = Core.cropRegion(480, 650, "avatar", 1, 0.5, 1);
    assert.deepEqual([r.sx, r.sy], [0, 170]);
    // bannière : image 1442×736 → bandeau 1442×576,8 centré ; offY = 1 → collé en bas
    r = Core.cropRegion(1442, 736, "banner");
    assert.ok(Math.abs(r.sw - 1442) < 1e-6 && Math.abs(r.sh - 576.8) < 1e-6 && Math.abs(r.maxY - 159.2) < 1e-6);
    r = Core.cropRegion(1442, 736, "banner", 1, 0.5, 1);
    assert.ok(Math.abs(r.sy - 159.2) < 1e-6 && r.sx === 0);
    // bannière plus large que 2,5:1 (3000×600) : bandeau de toute la hauteur, déplacement horizontal
    r = Core.cropRegion(3000, 600, "banner", 1, 0, 0.5);
    assert.deepEqual([r.sx, r.sy, r.sw, r.sh, r.maxX], [0, 0, 1500, 600, 1500]);
    r = Core.cropRegion(3000, 600, "banner", 1, 1, 0.5);
    assert.equal(r.sx, 1500);
    // zoom ×2 sur une bannière 3000×600 : bandeau 750×300
    r = Core.cropRegion(3000, 600, "banner", 2, 0.5, 0.5);
    assert.deepEqual([r.sx, r.sy, r.sw, r.sh], [1125, 150, 750, 300]);
    // valeurs absurdes : zoom borné, décalages bornés, jamais de zone hors image
    r = Core.cropRegion(100, 100, "avatar", 0, 9, -4);
    assert.deepEqual([r.sx, r.sy, r.sw, r.sh], [0, 0, 100, 100]);
    r = Core.cropRegion(100, 100, "avatar", 99, 9, -4);
    assert.deepEqual([r.sw, r.sx, r.sy], [12.5, 87.5, 0]);
    r = Core.cropRegion(100, 100, "avatar", undefined, NaN, null);
    assert.deepEqual([r.sx, r.sy, r.sw], [0, 0, 100]);
    assert.equal(Core.BANNER_ASPECT, 2.5);
});

test("recadrage : taille de l'image produite", () => {
    assert.deepEqual(Core.cropOutput({ sw: 600 }, "avatar"), { outW: 600, outH: 600 });
    assert.deepEqual(Core.cropOutput({ sw: 3000 }, "avatar"), { outW: 1024, outH: 1024 });   // pas d'upscale démesuré, plafond 1024
    assert.deepEqual(Core.cropOutput({ sw: 80 }, "avatar"), { outW: 256, outH: 256 });       // plancher 256
    assert.deepEqual(Core.cropOutput({ sw: 1442 }, "banner"), { outW: 1442, outH: 577 });
    assert.deepEqual(Core.cropOutput({ sw: 1500 }, "banner"), { outW: 1500, outH: 600 });
    assert.deepEqual(Core.cropOutput({ sw: 400 }, "banner"), { outW: 600, outH: 240 });
    assert.deepEqual(Core.cropOutput({ sw: 5000 }, "banner"), { outW: 1500, outH: 600 });
});

test("liens Imgur : hash extrait des différentes formes d'URL", () => {
    assert.equal(Core.imgurHashFromUrl("https://i.imgur.com/AbC1234.png"), "AbC1234");
    assert.equal(Core.imgurHashFromUrl("https://i.imgur.com/AbC1234.gifv"), "AbC1234");
    assert.equal(Core.imgurHashFromUrl("https://i.imgur.com/AbC1234.jpeg?foo=bar#x"), "AbC1234");
    assert.equal(Core.imgurHashFromUrl("https://imgur.com/AbC1234"), "AbC1234");
    assert.equal(Core.imgurHashFromUrl("  imgur.com/AbC1234  "), "AbC1234");
    assert.equal(Core.imgurHashFromUrl("https://i.imgur.com/bYGGXnq.gif"), "bYGGXnq");
    assert.equal(Core.imgurHashFromUrl("https://imgur.com/a/AbC1234"), null, "album → refusé");
    assert.equal(Core.imgurHashFromUrl("https://imgur.com/gallery/AbC1234"), null);
    assert.equal(Core.imgurHashFromUrl("https://imgur.com/user/robloxi"), null);
    assert.equal(Core.imgurHashFromUrl("https://example.com/AbC1234.png"), null, "pas Imgur");
    assert.equal(Core.imgurHashFromUrl("AbC1234"), "AbC1234", "hash nu accepté");
    assert.equal(Core.imgurHashFromUrl("banners"), null, "mot nu sans chiffre refusé");
    assert.equal(Core.imgurHashFromUrl(""), null);
    assert.equal(Core.imgurHashFromUrl(null), null);
    assert.equal(Core.imgurUrl("AbC1234"), "https://i.imgur.com/AbC1234.gif");
    // plusieurs liens, un par ligne, doublons ignorés
    const parsed = Core.parseImgurLinks("https://i.imgur.com/AbC1234.png\nhttps://imgur.com/Zz9Yy8X hop\nAbC1234\nhttps://google.com/x");
    assert.deepEqual(parsed.map(p => p.hash), ["AbC1234", "Zz9Yy8X"]);
    assert.deepEqual(Core.parseImgurLinks("rien ici"), []);
});

// ---------------------------------------------------------------------------
// Couleurs (mesures dans l'espace CIE Lab : L* = clarté 0..100, C = chroma)
// ---------------------------------------------------------------------------
function image(w, h, paint) {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const [r, g, b, a] = paint(x, y);
        const i = (y * w + x) * 4;
        data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = a ?? 255;
    }
    return data;
}
const rgb = hex => Core.hexToRgb(hex);
const lab = hex => Core.rgbToLab(...rgb(hex));
const L = hex => lab(hex)[0];
const C = hex => Core.chromaOf(lab(hex));
const hue = hex => { const [, a, b] = lab(hex); return ((Math.atan2(b, a) * 180 / Math.PI) + 360) % 360; };
const dE = (h1, h2) => Core.deltaE({ r: rgb(h1)[0], g: rgb(h1)[1], b: rgb(h1)[2] }, { r: rgb(h2)[0], g: rgb(h2)[1], b: rgb(h2)[2] });
function nearHue(hex, target, tol = 6) {
    let d = Math.abs(hue(hex) - hue(target));
    d = Math.min(d, 360 - d);
    assert.ok(d <= tol, `teinte ${hue(hex).toFixed(1)}° de ${hex} loin de ${hue(target).toFixed(1)}° (${target})`);
}
function inRange(hex, styleName) {
    const st = Core.STYLES[styleName];
    assert.ok(L(hex) >= st.lMin - 0.6 && L(hex) <= st.lMax + 0.6, `L*=${L(hex).toFixed(1)} hors [${st.lMin}, ${st.lMax}] pour ${hex}`);
}

test("couleurs : image bicolore → primaire = couleur dominante, accent = l'autre", () => {
    const r = Core.extractThemeColors(image(64, 64, x => (x < 40 ? [200, 40, 40] : [40, 60, 200])), 64, 64);
    nearHue(r.primary, "#c82828");
    nearHue(r.accent, "#283cc8");
    inRange(r.primary, "vibrant");
    inRange(r.accent, "vibrant");
    assert.ok(dE(r.primary, r.accent) > 18);
    // en mode "doux", les couleurs restent très proches de l'original
    const n = Core.extractThemeColors(image(64, 64, x => (x < 40 ? [200, 40, 40] : [40, 60, 200])), 64, 64, { style: "natural" });
    assert.ok(dE(n.primary, "#c82828") < 8, n.primary);
    assert.ok(dE(n.accent, "#283cc8") < 8, n.accent);
    // style "vif" plus coloré que "doux"
    assert.ok(C(r.primary) > C(n.primary));
});

test("couleurs : 3 zones 60/30/10 → ignore la couleur minoritaire pour l'accent", () => {
    const img = image(60, 60, (x, y) => (y < 36 ? [20, 160, 80] : y < 54 ? [230, 210, 30] : [250, 250, 250]));
    const r = Core.extractThemeColors(img, 60, 60, { mask: "none", style: "natural" });
    nearHue(r.primary, "#14a050", 4);
    nearHue(r.accent, "#e6d21e", 6);
    assert.ok(dE(r.accent, "#fafafa") > 25, "le blanc à 10 % ne doit pas devenir l'accent");
});

test("couleurs : masque circulaire → les coins sont ignorés", () => {
    const r = Core.extractThemeColors(image(64, 64, (x, y) => {
        const corner = (x < 8 || x > 55) && (y < 8 || y > 55);
        return corner ? [255, 0, 255] : [10, 120, 200];
    }), 64, 64);
    nearHue(r.primary, "#0a78c8", 4);
});

test("couleurs : pixels transparents ignorés, fallback si tout est transparent", () => {
    // moitié gauche opaque rouge, moitié droite transparente bleue
    const r = Core.extractThemeColors(image(32, 32, x => [255, 0, 0, x < 16 ? 255 : 0]), 32, 32);
    nearHue(r.primary, "#ff0000");
    const all = Core.extractThemeColors(image(8, 8, () => [1, 2, 3, 0]), 8, 8);
    assert.equal(all.primary, "#5865f2");
    assert.deepEqual(Core.extractThemeColors(null, 0, 0), { primary: "#5865f2", accent: "#eb459e" });
});

test("couleurs : image très claire → gris neutre lisible (pas de teinte inventée), accent distinct", () => {
    const r = Core.extractThemeColors(image(32, 32, () => [245, 240, 230]), 32, 32);
    inRange(r.primary, "vibrant");
    assert.ok(C(r.primary) < 10, `chroma=${C(r.primary).toFixed(1)} : une image quasi blanche doit rester neutre`);
    assert.ok(dE(r.primary, r.accent) >= 10, `accent trop proche : ${r.accent}`);
    assert.ok(L(r.accent) < L(r.primary), "accent plus sombre que le primaire clair");
});

test("couleurs : image très sombre → éclaircie pour rester visible, accent distinct", () => {
    const r = Core.extractThemeColors(image(32, 32, () => [8, 10, 12]), 32, 32);
    inRange(r.primary, "vibrant");
    assert.ok(dE(r.primary, r.accent) >= 10, `accent trop proche : ${r.accent}`);
    assert.ok(L(r.accent) > L(r.primary), "accent plus clair que le primaire sombre");
});

test("couleurs : styles vif / doux / sombre", () => {
    const img = image(48, 48, () => [90, 140, 190]);
    const v = Core.extractThemeColors(img, 48, 48, { style: "vibrant" });
    const n = Core.extractThemeColors(img, 48, 48, { style: "natural" });
    const d = Core.extractThemeColors(img, 48, 48, { style: "dark" });
    assert.ok(C(v.primary) > C(n.primary), `vif ${C(v.primary)} > doux ${C(n.primary)}`);
    assert.ok(L(d.primary) < L(n.primary), `sombre ${L(d.primary)} < doux ${L(n.primary)}`);
    inRange(v.primary, "vibrant"); inRange(n.primary, "natural"); inRange(d.primary, "dark");
});

test("couleurs : grande zone sombre + couleur présente → le style vif préfère la couleur, doux reste fidèle", () => {
    // 60 % quasi noir, 40 % orange (comme une photo de nuit avec des lumières chaudes)
    const img = image(60, 60, (x, y) => (Math.hypot(x - 30, y - 30) < 16 ? [235, 130, 30] : [14, 12, 10]));
    const v = Core.extractThemeColors(img, 60, 60, { style: "vibrant" });
    const n = Core.extractThemeColors(img, 60, 60, { style: "natural" });
    nearHue(v.primary, "#eb821e", 6);
    assert.ok(C(n.primary) < 10, `doux doit rester gris/neutre : ${n.primary}`);
    // une couleur représentée mais minoritaire (< 45 % du poids du dominant) ne vole pas la place
    const img2 = image(60, 60, (x, y) => (Math.hypot(x - 30, y - 30) < 10 ? [235, 30, 30] : [200, 200, 200]));
    const v2 = Core.extractThemeColors(img2, 60, 60, { style: "vibrant" });
    assert.ok(C(v2.primary) < 10, `attendu neutre, obtenu ${v2.primary}`);
});

test("couleurs : un détail < 8 % ne devient pas l'accent", () => {
    // 70 % bleu, 25 % vert, 5 % rouge (le rouge est avant tout un détail)
    const img = image(50, 20, (x, y) => (x < 35 ? [30, 60, 220] : x < 47 ? [30, 200, 80] : [240, 20, 20]));
    const r = Core.extractThemeColors(img, 50, 20, { mask: "none", style: "natural" });
    nearHue(r.primary, "#1e3cdc", 4);
    nearHue(r.accent, "#1ec850", 6);
});

test("couleurs : conversion Lab aller-retour et chroma cohérent", () => {
    for (const hex of ["#ff0000", "#00ff00", "#0000ff", "#808080", "#123456", "#fedcba", "#ffffff", "#000000", "#5a3fb8"]) {
        const [r, g, b] = rgb(hex);
        const labRgb = Core.labToRgb(...Core.rgbToLab(r, g, b));
        assert.ok(Math.abs(r - labRgb[0]) <= 1 && Math.abs(g - labRgb[1]) <= 1 && Math.abs(b - labRgb[2]) <= 1, `${hex} → ${labRgb}`);
    }
    assert.ok(C("#808080") < 1 && C("#ff0000") > 80);
    // Une couleur très saturée hors gamut est ramenée dans [0,255]
    const out = Core.labToRgb(55, 120, -120);
    assert.ok(out.every(v => v >= 0 && v <= 255));
    assert.match(Core.rgbToHex(255, 0, 16), /^#ff0010$/);
});

const style = { decoration: "1287835633485877369", effect: "1158572178179108968" };

test("apparence : SKU exacts pour YABDP4Nitro, sans doublons après une rotation", () => {
    const original = "Profil 🌙 " + yabdpEncode("n{abc,red}");
    const first = Core.buildBio(original, { style, colors: ["#123abc", "#abcdef"], bannerHash: "Zz9Yy8X" });
    const tags = yabdpReveal(first);
    assert.equal(tags.match(/\/a\d+/)[0].slice(2), style.decoration);
    assert.equal(tags.match(/fx\d+/)[0].slice(2), style.effect);
    assert.equal(Core.buildBio(first, { style }), first);
    const changed = Core.buildBio(first, { style: { effect: "1158572178179108969" } });
    assert.equal(yabdpReveal(changed), "Profil 🌙 n{abc,red} [#123abc,#abcdef] B{Zz9Yy8X} fx1158572178179108969");
    assert.equal(Core.buildBio(changed, { style: {}, colors: null, bannerHash: null }), original);
});

test("apparence : les codes écrits en clair et le statut restent intacts", () => {
    const literal = "🌺 /a12345 fx987";
    const bio = Core.buildBio(literal, { style });
    assert.equal(Core.buildBio(bio, { style: {} }), literal);
    assert.equal(Core.buildStatusText(bio, null), bio);
    assert.ok(Core.buildBio(bio, { bannerHash: "zzzz999" }).includes(yabdpEncode("fx" + style.effect)));
    for (const effect of ["1", "12345678901234567/a123", Number(style.effect), "fx" + style.effect]) {
        assert.throws(() => Core.buildBio("bio", { style: { effect } }), /invalide/);
    }
});

test("bio : 190 unités UTF-16 acceptées, 191 refusées, emojis et séparateurs compris", () => {
    const opts = { style, bannerHash: "bYGGXnq", colors: ["#abcdef", "#010203"] };
    const exact = Core.buildBio("🌙" + "x".repeat(46), opts);
    assert.equal(exact.length, 190);
    assert.equal(Core.checkBio(exact), exact);
    assert.throws(() => Core.checkBio("z" + exact), /191\/190/);
    const text = "a".repeat(58);
    assert.throws(() => Core.checkBio(Core.buildBio(text, opts)), /200\/190/);
    assert.equal(Core.checkBio(Core.buildBio(text, { ...opts, colors: null })).length, 165);
});

test("catalogue : dédoublonne, garde les SKU sous forme de chaînes et limite les aperçus au CDN Discord", () => {
    const src = "https://cdn.discordapp.com/media/v1/collectibles-shop/abc";
    const list = Core.catalogItems([{ name: "Quête", products: [{ name: "Chat", items: [
        { type: 0, asset: "a_" + "b".repeat(32), sku_id: style.decoration },
        { type: 1, sku_id: style.effect, thumbnailPreviewSrc: "https://example.com/image.jpg" },
        { type: 1, sku_id: style.effect, thumbnailPreviewSrc: src },
        { type: 1, sku_id: "1158572178179108969", thumbnailPreviewSrc: "https://cdn.discordapp.com.example.org/assets/image.png" },
        { type: 3, sku_id: "1158572178179108970" },
        { type: 0, sku_id: Number(style.decoration) }
    ] }] }]);
    assert.equal(list.length, 3);
    assert.match(list[0].src, /^https:\/\/cdn\.discordapp\.com\/avatar-decoration-presets\/a_b{32}\.png/);
    assert.ok(list[0].search.includes("chat quête"));
    assert.equal(list[1].src, src);
    assert.equal(list[2].src, null);
});
