/**
 * @name ProfileRotator
 * @author robloxi
 * @version 0.6.1
 * @description Change ta pp Discord automatiquement (durée réglable par pp, ex. 3 jours) ou via un stock de pps, et adapte le profil via YABDP4Nitro : décorations et effets par pp, couleurs du thème extraites de la pp + bannière (associée, globale ou en rotation ; recadrage et envoi sur Imgur intégrés), cachées en 3y3 invisible dans la bio.
 */

'use strict';

// ===========================================================================
//  CORE — fonctions pures (testables dans Node, aucune dépendance à Discord)
// ===========================================================================
const Core = (() => {
    // ---- 3y3 : identique à YABDP4Nitro (secondsightify) et Vencord FakeProfileThemes
    const TAG_OFFSET = 0xE0000; // bloc Unicode Tags U+E0000..U+E007F
    const isTag = cp => cp > TAG_OFFSET && cp < 0xE0080;

    /** Encode les caractères ASCII (1..126) en caractères invisibles. */
    function encode3y3(text) {
        return Array.from(String(text)).map(ch => {
            const cp = ch.codePointAt(0);
            return cp > 0 && cp < 127 ? String.fromCodePoint(cp + TAG_OFFSET) : ch;
        }).join("");
    }

    /** Décode tous les caractères 3y3 en ASCII, laisse le reste tel quel. */
    function decode3y3(text) {
        return Array.from(String(text ?? "")).map(ch => {
            const cp = ch.codePointAt(0);
            return isTag(cp) ? String.fromCodePoint(cp - TAG_OFFSET) : ch;
        }).join("");
    }

    const BIO_LIMIT = 190;
    const validSku = value => typeof value === "string" && /^[1-9]\d{16,19}$/.test(value);
    const PAYLOADS = {
        decoration: /\/a\d+/g,
        effect: /fx\d+/g,
        colors: /\[#[a-fA-F0-9]{6},#[a-fA-F0-9]{6}\]/g,
        banner: /B\{[A-Za-z0-9]{5,10}\}/g,
        pfp: /P\{[A-Za-z0-9]{5,10}\}/g
    };
    const HEX6 = /^#[0-9a-fA-F]{6}$/;
    const HASH = /^[A-Za-z0-9]{5,10}$/;

    /**
     * Retire de `text` les payloads 3y3 gérés par ce plugin (texte conservé,
     * les types non demandés restent intacts).
     */
    function stripPayloads(text, kinds) {
        text = String(text ?? "");
        if (!text.includes("\uDB40")) return text; // pas de caractère 3y3 (\uDB40 = surrogate haut de U+E0000..)
        const chars = Array.from(text);
        const decoded = chars.map(ch => {
            const cp = ch.codePointAt(0);
            return isTag(cp) ? String.fromCodePoint(cp - TAG_OFFSET) : ch;
        });
        const decodedStr = decoded.join("");
        const startOf = new Map(); // index dans decodedStr -> index dans chars
        let pos = 0;
        for (let i = 0; i < decoded.length; i++) { startOf.set(pos, i); pos += decoded[i].length; }
        const cut = new Array(chars.length).fill(false);
        for (const kind of kinds) {
            const re = new RegExp(PAYLOADS[kind].source, "g");
            let m;
            while ((m = re.exec(decodedStr)) !== null) {
                const s = startOf.get(m.index);
                const endIndex = m.index + m[0].length;
                const e = endIndex === decodedStr.length ? chars.length : startOf.get(endIndex);
                if (s === undefined || e === undefined) continue;
                let allTag = true;
                for (let i = s; i < e; i++) if (!isTag(chars[i].codePointAt(0))) { allTag = false; break; }
                if (!allTag) continue; // texte littéral de l'utilisateur, on n'y touche pas
                for (let i = s; i < e; i++) cut[i] = true;
            }
        }
        let out = "";
        for (let i = 0; i < chars.length; i++) if (!cut[i]) out += chars[i];
        return out.replace(/\s+$/g, "");
    }

    /** Accepte [#primaire, #accent] ou { primary, accent } ; renvoie null si invalide. */
    function colorPair(colors) {
        const pair = Array.isArray(colors) ? colors : colors ? [colors.primary, colors.accent] : null;
        return pair && HEX6.test(pair[0] ?? "") && HEX6.test(pair[1] ?? "") ? [pair[0].toLowerCase(), pair[1].toLowerCase()] : null;
    }
    /** Payload couleurs déjà présent dans une bio (ou null). */
    function existingColors(text) {
        const m = decode3y3(text).match(/\[#([a-fA-F0-9]{6}),#([a-fA-F0-9]{6})\]/);
        return m ? [`#${m[1].toLowerCase()}`, `#${m[2].toLowerCase()}`] : null;
    }
    /** Hash de bannière déjà présent dans une bio (ou null). */
    function existingBannerHash(text) {
        return decode3y3(text).match(/B\{([A-Za-z0-9]{5,10})\}/)?.[1] ?? null;
    }

    /**
     * Bio finale = bio nettoyée + couleurs + bannière.
     * `colors` / `bannerHash` : une valeur (écrire) · null (retirer) · "keep" ou undefined (conserver celle déjà présente).
     */
    function buildBio(currentBio, { colors, bannerHash, style } = {}) {
        const kinds = ["colors", "banner"];
        if (style) kinds.push("decoration", "effect");
        const bio = stripPayloads(currentBio, kinds);
        const pair = colors === "keep" || colors === undefined ? existingColors(currentBio) : colorPair(colors);
        const hash = bannerHash === "keep" || bannerHash === undefined ? existingBannerHash(currentBio)
            : (HASH.test(bannerHash ?? "") ? bannerHash : null);
        const parts = [];
        if (pair) parts.push(encode3y3(`[${pair[0]},${pair[1]}]`));
        if (hash) parts.push(encode3y3(`B{${hash}}`));
        if (style) {
            for (const [kind, prefix] of [["decoration", "/a"], ["effect", "fx"]]) {
                const sku = style[kind];
                if (sku == null) continue;
                if (!validSku(sku)) throw new Error("Identifiant de décoration ou d’effet invalide.");
                parts.push(encode3y3(prefix + sku));
            }
        }
        if (!parts.length) return bio;
        return bio ? bio + " " + parts.join(" ") : parts.join(" ");
    }

    // Compte aussi les paires de substitution des emojis et des balises 3y3.
    function checkBio(bio) {
        if (bio.length > BIO_LIMIT) throw new Error(`Bio trop longue (${bio.length}/${BIO_LIMIT}). Retire un accessoire ou désactive les couleurs 3y3 pour cette pp. Ton texte reste intact.`);
        return bio;
    }

    function catalogItems(categories) {
        const items = new Map();
        for (const category of categories) {
            for (const product of category.products ?? []) {
                for (const item of product.items ?? []) {
                    const sku = item.sku_id;
                    if (!validSku(sku) || ![0, 1].includes(item.type) || items.get(sku)?.src) continue;
                    const kind = item.type === 0 ? "decoration" : "effect";
                    let src = null;
                    if (kind === "decoration" && /^(?:a_)?[a-f0-9]{32}$/.test(item.asset)) {
                        src = "https://cdn.discordapp.com/avatar-decoration-presets/" + item.asset + ".png?size=128";
                    } else if (kind === "effect") {
                        src = [item.thumbnailPreviewSrc, item.reducedMotionSrc].find(url => typeof url === "string" && (url.startsWith("https://cdn.discordapp.com/assets/") || url.startsWith("https://cdn.discordapp.com/media/v1/collectibles-shop/"))) ?? null;
                    }
                    const name = String(item.title || product.name || sku);
                    items.set(sku, { sku, kind, name, src, search: [name, category.name, sku].join(" ").toLowerCase() });
                }
            }
        }
        return [...items.values()];
    }

    /** Statut final = statut nettoyé + pp 3y3 (optionnel). */
    function buildStatusText(currentText, pfpHash) {
        const text = stripPayloads(currentText, ["pfp"]);
        if (!pfpHash || !HASH.test(pfpHash)) return text;
        const enc = encode3y3(`P{${pfpHash}}`);
        return text ? text + " " + enc : enc;
    }

    // ---- Imgur : YABDP4Nitro n'accepte que des images i.imgur.com, identifiées par leur hash
    const IMGUR_URL = /imgur\.com\/([A-Za-z0-9]{5,10})(?:\.[a-z]{3,4})?(?:[?#]\S*)?/i;
    /** Hash Imgur depuis un lien (`https://i.imgur.com/AbC1234.png`, `https://imgur.com/AbC1234`) ou un hash nu. */
    function imgurHashFromUrl(url) {
        const s = String(url ?? "").trim();
        if (!s) return null;
        if (/imgur\.com\/(a|gallery|t|user|account|search)\b/i.test(s)) return null; // album / page spéciale
        const m = IMGUR_URL.exec(s);
        if (m) return m[1];
        if (/^[A-Za-z0-9]{7}$/.test(s) && /[0-9]/.test(s)) return s; // hash nu (7 caractères)
        return null;
    }
    /** URL affichée par YABDP4Nitro pour un hash (fonctionne pour les images fixes et animées). */
    const imgurUrl = hash => `https://i.imgur.com/${hash}.gif`;
    /** Vrai si le texte est une page Imgur (publication, album `/a/`, galerie, topic, page d'image). */
    const IMGUR_PAGE = /https?:\/\/(?:www\.|m\.)?imgur\.com\/(?:a\/|gallery\/|t\/[A-Za-z0-9]+\/)?([A-Za-z0-9]{5,10})(?:[/?#]\S*)?/i;
    function imgurPageUrl(text) {
        const m = IMGUR_PAGE.exec(String(text ?? "").trim());
        return m ? `https://imgur.com/a/${m[1]}` : null;
    }
    /**
     * Hash de l'image contenue dans une page Imgur (publique) : meta « twitter:image » puis « og:image »
     * (la couverture Facebook « …png?fb » a un identifiant tronqué : on l'ignore), sinon 1re image.
     */
    const IMGUR_IMAGE_IN_HTML = /i\.imgur\.com\/([A-Za-z0-9]{5,10})\.(?:jpe?g|png|gifv?|webp)/i;
    function imgurHashFromHtml(html) {
        const h = String(html ?? "");
        const tags = [...h.matchAll(/<meta[^>]+>/gi)].map(m => m[0])
            .filter(tag => /twitter:image/i.test(tag) ? !/\?fb/.test(tag) : /og:image/i.test(tag) && !/\?fb/.test(tag))
            .sort((a, b) => /twitter:image/i.test(a) ? -1 : /twitter:image/i.test(b) ? 1 : 0);
        for (const tag of tags) {
            const m = IMGUR_IMAGE_IN_HTML.exec(tag);
            if (m) return m[1];
        }
        const any = /i\.imgur\.com\/([A-Za-z0-9]{5,10})\.(?:jpe?g|png|gifv?|webp)(?!\?fb)/i.exec(h);
        return any ? any[1] : null;
    }
    /** Liens séparés par des espaces / retours à la ligne → [{ hash, url }] (doublons ignorés). */
    function parseImgurLinks(text) {
        const out = [];
        for (const token of String(text ?? "").split(/\s+/)) {
            const hash = imgurHashFromUrl(token);
            if (hash && !out.some(o => o.hash === hash)) out.push({ hash, url: token });
        }
        return out;
    }

    // ---- Planification
    const DAY_MS = 86400000;
    const pad2 = n => (n < 10 ? "0" + n : String(n));
    const dateKey = d => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
    const formatDateTime = d => d.toLocaleString("fr-FR", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
    function parseHHMM(s) {
        const m = /^(\d{1,2}):(\d{2})$/.exec(String(s ?? "").trim());
        if (!m) return 0;
        return Math.min(23, +m[1]) * 60 + Math.min(59, +m[2]);
    }
    /** Numéro du jour local (entier, indépendant de l'heure d'été/hiver). */
    const dayNumber = d => Math.floor(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS);
    /**
     * Numéro du créneau en cours. Un créneau = une « journée » qui commence à l'heure
     * choisie (00:00 par défaut) : le créneau du 3 décembre dure du 3 à 00:00 au 4 à 00:00.
     */
    function slotNumber(now, minutes) {
        const d = new Date(now);
        const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate());
        return d.getTime() - midnight.getTime() >= minutes * 60000 ? dayNumber(d) : dayNumber(d) - 1;
    }
    /** Date locale du début d'un créneau. */
    function slotStart(slot, minutes) {
        const utc = new Date(slot * DAY_MS);
        return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate(), 0, minutes, 0, 0);
    }
    /**
     * État d'une piste exprimé en créneaux, à partir de l'instant réel (ms) où l'élément
     * actif a pris son service. C'est cet instant qui est mémorisé : si l'utilisateur change
     * l'heure de rotation, le planning est recalculé avec la nouvelle heure (rattrapage si
     * elle est déjà passée), au lieu de rester bloqué sur un numéro de créneau périmé.
     */
    function trackSlots(st, minutes) {
        const valid = typeof st?.activeIndex === "number" && st.activeIndex >= 0;
        return {
            activeIndex: valid ? st.activeIndex : null,
            activeSinceSlot: valid && typeof st.activeSinceMs === "number" ? slotNumber(st.activeSinceMs, minutes) : null
        };
    }
    const slotKey = (now, minutes) => dateKey(slotStart(slotNumber(now, minutes), minutes));
    function msUntilNextSlot(now, minutes) {
        return slotStart(slotNumber(now, minutes) + 1, minutes).getTime() - now;
    }
    function pickNextIndex(lastIndex, count, order, random = Math.random) {
        if (count <= 0) return -1;
        if (order === "random") {
            if (count === 1) return 0;
            let i = lastIndex;
            for (let tries = 0; tries < 20 && i === lastIndex; tries++) i = Math.floor(random() * count);
            return i === lastIndex ? (lastIndex + 1) % count : i;
        }
        return ((lastIndex ?? -1) + 1) % count;
    }
    /**
     * Établit le planning d'une liste dont chaque élément reste `durations[i]` créneaux.
     * st = { activeIndex, activeSinceSlot }. Renvoie { index, sinceSlot, changed } ou null.
     * - rien d'actif → première entrée à activer maintenant ;
     * - dans la durée de l'élément actif → inchangé ;
     * - durée écoulée : en mode séquentiel, on *avance dans le calendrier* jusqu'à l'élément
     *   qui devrait être actif aujourd'hui (si Discord était fermé plusieurs jours, on ne
     *   « rattrape » pas tout, on saute directement à celui d'aujourd'hui) ; en aléatoire,
     *   on tire simplement un autre élément, actif dès maintenant.
     */
    function walkSchedule(durations, st, nowSlot, order = "sequential", random = Math.random) {
        const n = durations.length;
        if (!n) return null;
        const dur = i => Math.max(1, Math.floor(durations[i]) || 1);
        const inactive = st.activeIndex === null || st.activeIndex === undefined || st.activeIndex < 0 || st.activeIndex >= n
            || st.activeSinceSlot === null || st.activeSinceSlot === undefined;
        if (inactive) return { index: pickNextIndex(-1, n, order, random), sinceSlot: nowSlot, changed: true };
        const i0 = st.activeIndex;
        if (nowSlot < st.activeSinceSlot + dur(i0)) return { index: i0, sinceSlot: st.activeSinceSlot, changed: false };
        if (order === "random") return { index: pickNextIndex(i0, n, "random", random), sinceSlot: nowSlot, changed: true };
        if (n === 1) {
            const k = Math.floor((nowSlot - st.activeSinceSlot) / dur(0));
            return { index: i0, sinceSlot: st.activeSinceSlot + k * dur(0), changed: false };
        }
        let i = i0, s = st.activeSinceSlot, guard = 0;
        while (guard++ < 10000 && nowSlot >= s + dur(i)) { s += dur(i); i = (i + 1) % n; }
        if (guard > 10000) return { index: i0, sinceSlot: nowSlot, changed: false };
        return { index: i, sinceSlot: s, changed: i !== i0 };
    }

    // ---- Recadrage (ce que Discord montre réellement)
    const clamp01 = v => clamp(Number.isFinite(+v) ? +v : 0.5, 0, 1);
    /** Rapport largeur/hauteur d'une bannière de profil Discord (600×240). */
    const BANNER_ASPECT = 2.5;
    /**
     * Partie de l'image (en pixels) visible dans le cadre. kind : "avatar" (carré, affiché en rond)
     * ou "banner" (bandeau). zoom 1 = toute la largeur/hauteur utile ; offX/offY 0..1 = position.
     */
    function cropRegion(w, h, kind, zoom = 1, offX = 0.5, offY = 0.5) {
        const z = clamp(Number.isFinite(+zoom) ? +zoom : 1, 1, 8);
        let sw, sh;
        if (kind === "banner") { sh = Math.min(h, w / BANNER_ASPECT) / z; sw = sh * BANNER_ASPECT; }
        else { sw = sh = Math.min(w, h) / z; }
        const maxX = Math.max(0, w - sw), maxY = Math.max(0, h - sh);
        return { sx: clamp01(offX) * maxX, sy: clamp01(offY) * maxY, sw, sh, maxX, maxY };
    }
    /** Taille de l'image produite par le recadrage (pas de mise à l'échelle déraisonnable). */
    function cropOutput(region, kind) {
        if (kind === "banner") {
            const outW = Math.min(1500, Math.max(600, Math.round(region.sw)));
            return { outW, outH: Math.round(outW / BANNER_ASPECT) };
        }
        const out = Math.min(1024, Math.max(256, Math.round(region.sw)));
        return { outW: out, outH: out };
    }

    // ---- Couleurs
    const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
    const rgbToHex = (r, g, b) => "#" + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("");
    function hexToRgb(hex) {
        const m = /^#?([a-fA-F0-9]{6})$/.exec(String(hex ?? ""));
        if (!m) return null;
        const n = parseInt(m[1], 16);
        return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    function hexToInt(hex) {
        const m = /^#?([a-fA-F0-9]{6})$/.exec(String(hex ?? ""));
        return m ? parseInt(m[1], 16) : null;
    }

    // Distance perceptuelle (CIE76 sur Lab)
    function rgbToLab(R, G, B) {
        const f = v => { v /= 255; return v > 0.04045 ? ((v + 0.055) / 1.055) ** 2.4 : v / 12.92; };
        const rl = f(R), gl = f(G), bl = f(B);
        let x = (rl * 0.4124 + gl * 0.3576 + bl * 0.1805) / 0.95047;
        let y = rl * 0.2126 + gl * 0.7152 + bl * 0.0722;
        let z = (rl * 0.0193 + gl * 0.1192 + bl * 0.9505) / 1.08883;
        const g = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
        x = g(x); y = g(y); z = g(z);
        return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
    }
    /** Lab → sRGB, en réduisant le chroma si la couleur sort de l'écran. */
    function labToRgb(L, a, b) {
        const inv = t => { const t3 = t ** 3; return t3 > 0.008856 ? t3 : (t - 16 / 116) / 7.787; };
        const enc = v => (v > 0.0031308 ? 1.055 * v ** (1 / 2.4) - 0.055 : 12.92 * v) * 255;
        const toRgb = (L2, a2, b2) => {
            const fy = (L2 + 16) / 116;
            const x = inv(fy + a2 / 500) * 0.95047, y = inv(fy), z = inv(fy - b2 / 200) * 1.08883;
            return [enc(x * 3.2406 + y * -1.5372 + z * -0.4986), enc(x * -0.9689 + y * 1.8758 + z * 0.0415), enc(x * 0.0557 + y * -0.2040 + z * 1.0570)];
        };
        let rgb = toRgb(L, a, b), k = 1;
        for (let i = 0; i < 14 && rgb.some(v => v < -0.5 || v > 255.5); i++) {
            k *= 0.88;
            rgb = toRgb(L, a * k, b * k);
        }
        return rgb.map(v => clamp(Math.round(v), 0, 255));
    }
    const chromaOf = ([, a, b]) => Math.sqrt(a * a + b * b);
    function deltaE(c1, c2) {
        const a = rgbToLab(c1.r, c1.g, c1.b), b = rgbToLab(c2.r, c2.g, c2.b);
        return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2);
    }

    // Quantification "median cut"
    const CH = ["r", "g", "b"];
    function makeBox(pixels) {
        const min = [255, 255, 255], max = [0, 0, 0];
        let weight = 0;
        for (const p of pixels) {
            weight += p.w;
            for (let i = 0; i < 3; i++) {
                const v = p[CH[i]];
                if (v < min[i]) min[i] = v;
                if (v > max[i]) max[i] = v;
            }
        }
        const ranges = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
        const wi = ranges[0] >= ranges[1] && ranges[0] >= ranges[2] ? 0 : ranges[1] >= ranges[2] ? 1 : 2;
        return { pixels, weight, maxRange: ranges[wi], channel: CH[wi] };
    }
    function quantize(pixels, maxBoxes) {
        const boxes = [makeBox(pixels)];
        while (boxes.length < maxBoxes) {
            let best = -1, bestScore = 0;
            for (let i = 0; i < boxes.length; i++) {
                const bx = boxes[i];
                if (bx.pixels.length < 2 || bx.maxRange <= 6) continue;
                const score = bx.weight * (bx.maxRange / 255);
                if (score > bestScore) { bestScore = score; best = i; }
            }
            if (best < 0) break;
            const bx = boxes.splice(best, 1)[0];
            bx.pixels.sort((a, b) => a[bx.channel] - b[bx.channel]);
            let acc = 0, split = 1;
            for (let i = 0; i < bx.pixels.length - 1; i++) {
                acc += bx.pixels[i].w;
                if (acc >= bx.weight / 2) { split = i + 1; break; }
            }
            boxes.push(makeBox(bx.pixels.slice(0, split)), makeBox(bx.pixels.slice(split)));
        }
        return boxes
            .map(bx => {
                let r = 0, g = 0, b = 0;
                for (const p of bx.pixels) { r += p.r * p.w; g += p.g * p.w; b += p.b * p.w; }
                return { r: r / bx.weight, g: g / bx.weight, b: b / bx.weight, weight: bx.weight };
            })
            .sort((a, b) => b.weight - a.weight);
    }

    // Styles appliqués dans l'espace perceptuel CIE Lab :
    // L* = clarté (0..100), chroma = intensité de la couleur (≈0 = gris).
    const STYLES = {
        vibrant: { chromaBoost: 0.35, lMin: 32, lMax: 55, preferColorful: 0.45 },
        natural: { chromaBoost: 0.10, lMin: 28, lMax: 62, preferColorful: 0 },
        dark:    { chromaBoost: 0.20, lMin: 22, lMax: 40, preferColorful: 0.45 }
    };

    /** Ramène une couleur vers une teinte lisible (texte blanc dessus) selon le style. */
    function adjust(color, style) {
        const lab = rgbToLab(color.r, color.g, color.b);
        let [L, a, b] = lab;
        const C = chromaOf(lab);
        if (C > 12 && style.chromaBoost > 0) {
            const target = C + style.chromaBoost * (105 - C) * (C / (C + 40));
            a *= target / C;
            b *= target / C;
        }
        L = clamp(L, style.lMin, style.lMax);
        const rgb = labToRgb(L, a, b);
        return { r: rgb[0], g: rgb[1], b: rgb[2] };
    }

    /** Accent dérivé de la couleur principale (image quasi monochrome). */
    function deriveAccent(primary, style) {
        const [L, a, b] = rgbToLab(primary.r, primary.g, primary.b);
        const C = chromaOf([L, a, b]);
        const target = Math.max(C, 14);
        const k = C > 0.5 ? target / C : 0;
        const L2 = clamp(L > 42 ? L - 13 : L + 13, style.lMin, style.lMax + 10);
        const rgb = labToRgb(L2, a * k, b * k);
        return { r: rgb[0], g: rgb[1], b: rgb[2] };
    }

    /**
     * Extrait { primary, accent } depuis un buffer RGBA.
     * opts: { style, maxBoxes, mask: "circle"|"none", minAccentDistance }
     */
    function extractThemeColors(rgba, width, height, opts = {}) {
        const fallback = { primary: "#5865f2", accent: "#eb459e" };
        if (!rgba || !width || !height) return fallback;
        const mask = opts.mask === "none" ? "none" : "circle";
        const pixels = [];
        const cx = (width - 1) / 2, cy = (height - 1) / 2, rad = Math.min(cx, cy) || 1;
        for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
                const i = (y * width + x) * 4;
                if (rgba[i + 3] < 128) continue;
                let w = 1;
                if (mask === "circle") {
                    const dx = (x - cx) / rad, dy = (y - cy) / rad;
                    const dist = Math.sqrt(dx * dx + dy * dy);
                    if (dist > 1) continue; // coin de l'avatar rond : invisible
                    w = 1 + (1 - dist); // le centre pèse plus lourd
                }
                pixels.push({ r: rgba[i], g: rgba[i + 1], b: rgba[i + 2], w });
            }
        }
        if (!pixels.length) return fallback;
        const palette = quantize(pixels, opts.maxBoxes ?? 10);
        const style = STYLES[opts.style] ?? STYLES.vibrant;
        const total = palette.reduce((s, c) => s + c.weight, 0);

        // Couleur principale : la plus dominante, sauf si elle est neutre
        // (noir/blanc/gris) et qu'une couleur vraiment colorée a un poids
        // comparable — une grande zone sombre donnerait un thème gris sans
        // intérêt. Désactivé pour le style "doux" (fidèle).
        let top = palette[0];
        const topChroma = chromaOf(rgbToLab(top.r, top.g, top.b));
        if (style.preferColorful > 0 && topChroma < 12) {
            let best = topChroma;
            for (const c of palette) {
                if (c.weight < style.preferColorful * palette[0].weight) break; // trié par poids décroissant
                const chroma = chromaOf(rgbToLab(c.r, c.g, c.b));
                if (chroma >= 12 && chroma > best) { best = chroma; top = c; }
            }
        }

        // Accent : première couleur nettement différente qui pèse assez lourd
        // (un détail < 8 % de l'image n'est pas un accent).
        let candidate = null;
        for (const c of palette) {
            if (c === top || c.weight < 0.08 * total) continue;
            if (deltaE(top, c) >= (opts.minAccentDistance ?? 18)) { candidate = c; break; }
        }
        const primary = adjust(top, style);
        let accent = candidate ? adjust(candidate, style) : deriveAccent(primary, style);
        if (deltaE(primary, accent) < 10) accent = deriveAccent(primary, { ...style, lMax: style.lMax + 12 });
        return { primary: rgbToHex(primary.r, primary.g, primary.b), accent: rgbToHex(accent.r, accent.g, accent.b) };
    }

    return {
        BIO_LIMIT, checkBio, validSku, catalogItems, TAG_OFFSET, isTag, encode3y3, decode3y3, stripPayloads, colorPair, existingColors, existingBannerHash, buildBio, buildStatusText,
        imgurHashFromUrl, imgurUrl, parseImgurLinks, imgurPageUrl, imgurHashFromHtml,
        parseHHMM, dateKey, formatDateTime, dayNumber, slotNumber, slotStart, slotKey, msUntilNextSlot, trackSlots, pickNextIndex, walkSchedule,
        rgbToHex, hexToRgb, hexToInt, rgbToLab, labToRgb, chromaOf, deltaE, quantize, extractThemeColors, deriveAccent, STYLES,
        clamp01, BANNER_ASPECT, cropRegion, cropOutput
    };
})();

// ===========================================================================
//  HELPERS "NAVIGATEUR" (canvas, IndexedDB, fichiers)
// ===========================================================================
const Browser = (() => {
    const DB_NAME = "bd-profilerotator";
    let dbPromise = null;
    function openDb() {
        if (dbPromise) return dbPromise;
        dbPromise = new Promise((resolve, reject) => {
            const req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = () => req.result.createObjectStore("assets");
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
        }).catch(err => { dbPromise = null; throw err; });
        return dbPromise;
    }
    async function tx(mode, fn) {
        const db = await openDb();
        return new Promise((resolve, reject) => {
            const t = db.transaction("assets", mode);
            const req = fn(t.objectStore("assets"));
            t.oncomplete = () => resolve(req ? req.result : undefined);
            t.onerror = () => reject(t.error);
            t.onabort = () => reject(t.error);
        });
    }
    const Assets = {
        get: key => tx("readonly", st => st.get(key)),
        put: (key, blob) => tx("readwrite", st => st.put(blob, key)),
        delete: key => tx("readwrite", st => st.delete(key))
    };

    const blobToDataURL = blob => new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(r.result);
        r.onerror = () => reject(r.error);
        r.readAsDataURL(blob);
    });
    const blobToBase64 = blob => blobToDataURL(blob).then(url => url.slice(url.indexOf(",") + 1));

    /** Télécharge une image (CDN Imgur : CORS ouvert) pour en tirer les couleurs. */
    async function fetchImageBitmap(url) {
        const bd = (typeof BdApi !== "undefined" ? BdApi : globalThis.BdApi);
        const res = await bd.Net.fetch(url, { cache: "force-cache" });
        if (!res.ok) throw new Error(`HTTP ${res.status} en téléchargeant l'image`);
        return createImageBitmap(await res.blob());
    }

    /** Couleurs dominantes d'un Bitmap (échantillonné en 96x96). */
    function colorsFromBitmap(bitmap, opts = {}) {
        const size = 96;
        const c = document.createElement("canvas");
        c.width = size; c.height = size;
        const ctx = c.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(bitmap, 0, 0, size, size);
        const data = ctx.getImageData(0, 0, size, size).data;
        return Core.extractThemeColors(data, size, size, opts);
    }
    async function colorsFromUrl(url, opts = {}) {
        const bitmap = await fetchImageBitmap(url);
        try { return colorsFromBitmap(bitmap, opts); } finally { bitmap.close(); }
    }

    async function isGifFile(file) {
        if (!file) return false;
        if (file.type === "image/gif") return true;
        try {
            const b = new Uint8Array(await file.slice(0, 4).arrayBuffer());
            return b.length === 4 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38; // "GIF8"
        } catch (e) { return /\.gif$/i.test(file.name || ""); }
    }

    /**
     * Importe un fichier image : redimensionne (max `maxSize`, min 512), convertit
     * GIF/APNG en image fixe (1ère frame) — sauf si `preserveGif` est activé (bannières
     * animées envoyées sur Imgur) — et calcule ses couleurs.
     */
    async function importImage(file, { maxSize = 1024, mask = "circle", style = "vibrant", preserveGif = false } = {}) {
        const bitmap = await createImageBitmap(file);
        try {
            if (preserveGif && await isGifFile(file)) {
                const blob = file.type === "image/gif" ? file : new Blob([file], { type: "image/gif" });
                return { blob, width: bitmap.width, height: bitmap.height, animated: true, colors: colorsFromBitmap(bitmap, { mask, style }) };
            }
            const longest = Math.max(bitmap.width, bitmap.height);
            let scale = Math.min(1, maxSize / longest);
            if (longest * scale < 512 && mask !== "none") scale = 512 / longest;
            const w = Math.max(1, Math.round(bitmap.width * scale));
            const h = Math.max(1, Math.round(bitmap.height * scale));
            const c = document.createElement("canvas");
            c.width = w; c.height = h;
            const ctx = c.getContext("2d");
            ctx.imageSmoothingQuality = "high";
            ctx.drawImage(bitmap, 0, 0, w, h);
            const type = file.type === "image/jpeg" ? "image/jpeg" : "image/png";
            const blob = await new Promise(r => c.toBlob(r, type, 0.92));
            if (!blob) throw new Error("Conversion d'image impossible");
            return { blob, width: w, height: h, colors: colorsFromBitmap(bitmap, { mask, style }) };
        } finally {
            bitmap.close();
        }
    }

    const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

    /** Découpe la région `region` (voir Core.cropRegion) et la renvoie en Blob. */
    async function cropToBlob(bitmap, region, outW, outH, type = "image/png") {
        const c = document.createElement("canvas");
        c.width = outW; c.height = outH;
        const ctx = c.getContext("2d");
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(bitmap, region.sx, region.sy, region.sw, region.sh, 0, 0, outW, outH);
        const blob = await new Promise(r => c.toBlob(r, type, 0.92));
        if (!blob) throw new Error("Recadrage impossible");
        return blob;
    }

    return { Assets, blobToDataURL, blobToBase64, importImage, colorsFromBitmap, colorsFromUrl, uid, cropToBlob };
})();

// ===========================================================================
//  API DISCORD / IMGUR
// ===========================================================================
const Api = (() => {
    let httpModule; // undefined = pas encore cherché, null = introuvable
    let dispatcher = null;      // le dispatcher de Discord, une fois trouvé
    let fetchProfileFn = null;  // « fetchProfile » de Discord, une fois trouvé (une recherche infructueuse est retentée)
    let superProps;
    let superPropsSource = "";
    let lastTransport = ""; // "module" | "fetch" | "XMLHttpRequest"
    let lastError = "";     // dernière erreur de transport (pour le diagnostic)

    const getBd = () => (typeof BdApi !== "undefined" ? BdApi : globalThis.BdApi);

    /**
     * Module HTTP interne de Discord (token, versioning, en-têtes du client gérés par Discord).
     * Sa méthode de suppression s'appelle `del` (pas `delete`) : c'est ce qui le distingue des
     * autres modules qui exposent get/post/put/patch. Chaque candidat est vérifié par une vraie
     * requête GET /users/@me avant d'être utilisé.
     */
    function byKeys(...keys) {
        const bd = getBd();
        if (!bd?.Webpack) return null;
        try { const m = bd.Webpack.getByKeys?.(...keys); if (m) return m; } catch (e) { /* ignore */ }
        try { const m = bd.Webpack.getByProps?.(keys); if (m) return m; } catch (e) { /* ignore */ }
        try { const m = bd.Webpack.getModule?.(x => x && typeof x === "object" && keys.every(k => k in x)); if (m) return m; } catch (e) { /* ignore */ }
        return null;
    }

    function findHttp() {
        if (httpModule !== undefined) return httpModule;
        httpModule = null;
        const bd = getBd();
        if (!bd?.Webpack) return null;
        const isHttp = m => !!m && typeof m === "object"
            && ["get", "post", "put", "patch", "del"].every(k => typeof m[k] === "function");
        const candidates = [];
        candidates.push(byKeys("get", "post", "put", "patch", "del"));
        try { candidates.push(bd.Webpack.getModule(isHttp)); } catch (e) { /* ignore */ }
        try { candidates.push(bd.Webpack.getModule(m => !!m && typeof m.del === "function" && typeof m.put === "function" && typeof m.patch === "function")); } catch (e) { /* ignore */ }
        for (const c of candidates) if (isHttp(c)) { httpModule = c; break; }
        return httpModule;
    }

    function getToken() {
        const bd = getBd();
        if (!bd?.Webpack) return null;
        const stores = bd.Webpack.Stores;
        const tryStore = st => { try { if (typeof st?.getToken === "function") return st.getToken() || null; } catch (e) { /* ignore */ } return null; };
        let token = tryStore(stores?.AuthenticationStore) || tryStore(stores?.default?.AuthenticationStore);
        if (!token) {
            token = tryStore(byKeys("getToken"));
        }
        return token;
    }

    /**
     * X-Super-Properties : depuis 2024, Discord répond « 400 » avec un corps vide aux requêtes de
     * compte qui n'en ont pas. On le prend dans le client quand on le trouve, sinon on le calcule
     * (c'est un simple JSON en base64 décrivant le client).
     */
    function looksLikeSuperProps(v) {
        try { const j = JSON.parse(atob(v)); return !!j && typeof j === "object" && ("os" in j || "browser" in j); } catch (e) { return false; }
    }
    function computeSuperProps() {
        const ua = navigator.userAgent || "";
        const ver = /Windows NT ([\d.]+)/i.exec(ua)?.[1] ?? "";
        const build = parseInt(/discord\/[\d]+\.([\d]+)\.([\d]+)/i.exec(ua)?.[2], 10) || 0;
        return btoa(JSON.stringify({
            os: /Windows/i.test(ua) ? "Windows" : /Mac/i.test(ua) ? "Mac OS X" : /Linux/i.test(ua) ? "Linux" : "Unknown",
            browser: "Discord Client",
            release: ver, os_version: ver,
            os_arch: /arm|aarch64/i.test(ua) ? "arm64" : "x64",
            system_locale: (navigator.language || "en-US").replace(/[^\x20-\x7e]/g, ""),
            client_build_number: build, native_build_number: build,
            client_event_source: null, design_id: 0
        }));
    }
    function getSuperProps() {
        if (superProps !== undefined) return superProps;
        superProps = computeSuperProps();
        superPropsSource = "calculé par le plugin";
        const bd = getBd();
        for (const name of ["superPropertiesBase64", "superPropBase64", "getSuperPropertiesBase64", "getSuperPropBase64"]) {
            try {
                const m = byKeys(name);
                let v = m?.[name];
                if (typeof v === "function") { try { v = v(); } catch (e) { v = null; } }
                if (typeof v === "string" && looksLikeSuperProps(v)) { superProps = v; superPropsSource = `trouvé dans le client (${name})`; break; }
            } catch (e) { /* essai suivant */ }
        }
        return superProps;
    }

    /** Repli si fetch renvoie une erreur sans corps : même requête en XMLHttpRequest. */
    function xhrRequest(method, path, headers, payload) {
        return new Promise((resolve, reject) => {
            try {
                const xhr = new XMLHttpRequest();
                xhr.open(method, `https://discord.com/api/v9${path}`, true);
                xhr.timeout = 20000;
                for (const k in headers) xhr.setRequestHeader(k, headers[k]);
                xhr.onload = () => resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, text: xhr.responseText ?? "", headers: xhr.getAllResponseHeaders() });
                xhr.onerror = () => reject(new Error("XMLHttpRequest : erreur réseau"));
                xhr.ontimeout = () => reject(new Error("XMLHttpRequest : délai de 20 s dépassé"));
                xhr.send(payload ?? null);
            } catch (e) { reject(e); }
        });
    }

    /** Quelques en-têtes de réponse utiles quand Discord répond sans corps. */
    function headerSummary(res) {
        try {
            const h = res?.headers;
            if (!h) return "";
            const obj = typeof h.entries === "function" ? Object.fromEntries(h.entries()) : h;
            return ["content-type", "server", "cf-ray", "retry-after", "x-ratelimit-remaining", "x-ratelimit-reset-after", "x-ratelimit-scope", "x-denied-reason", "x-trace-id", "x-script-name"]
                .filter(k => obj[k] !== undefined).map(k => `${k}=${obj[k]}`).join(", ");
        } catch (e) { return ""; }
    }

    async function rawFetch(method, path, body) {
        const bd = getBd();
        const token = getToken();
        if (!token) throw new Error("Token Discord introuvable");
        const headers = { Authorization: token, "Content-Type": "application/json", Accept: "application/json", "X-Super-Properties": getSuperProps() };
        const payload = body === undefined ? undefined : JSON.stringify(body);
        let status = 0, ok = false, text = "", extra = "";
        lastTransport = "fetch";
        try {
            const res = await withTimeout(() => bd.Net.fetch(`https://discord.com/api/v9${path}`, { method, headers, body: payload }), 20000, `Discord (${method} ${path}, BdApi.Net.fetch)`);
            status = res.status; ok = res.ok; text = await withTimeout(() => res.text(), 10000, "lecture de la réponse de Discord"); extra = headerSummary(res);
        } catch (e) { text = ""; lastError = describe(e); }
        if (!ok && !text) { // réponse sans corps (ou fetch en panne) : on retente en XMLHttpRequest
            const alt = await xhrRequest(method, path, headers, payload).catch(e => { lastError = describe(e); return null; });
            if (alt && (alt.text || alt.ok)) { status = alt.status; ok = alt.ok; text = alt.text; extra = alt.headers || ""; lastTransport = "XMLHttpRequest"; }
        }
        if (!ok && !text) { // puis avec le fetch de Discord lui-même (il ajoute ses propres en-têtes)
            try {
                const res = await withTimeout(() => window.fetch(`https://discord.com/api/v9${path}`, { method, headers, body: payload }), 20000, `Discord (${method} ${path}, fetch)`);
                const t = await withTimeout(() => res.text(), 10000, "lecture de la réponse de Discord");
                if (t || res.ok) { status = res.status; ok = res.ok; text = t; extra = headerSummary(res); lastTransport = "fetch de Discord"; }
            } catch (e) { lastError = describe(e); /* on garde le premier résultat */ }
        }
        let data;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
        if (!ok) throw httpError(data, status, text, [extra, lastError].filter(Boolean).join(" · "));
        return data;
    }

    function httpError(data, status, rawText = "", headers = "") {
        let detail = "";
        if (data && typeof data === "object") {
            detail = data.message || "";
            if (data.code) detail += ` (code ${data.code})`;
            const errs = [];
            const walk = (o, p) => {
                if (!o || typeof o !== "object") return;
                if (typeof o._errors === "object") for (const e of o._errors) errs.push(`${p}: ${e.code ?? ""} ${e.message ?? ""}`);
                for (const k in o) if (k !== "_errors") walk(o[k], p ? `${p}.${k}` : k);
            };
            walk(data.errors, "");
            if (errs.length) detail += " — " + errs.join("; ");
            if (!detail) detail = JSON.stringify(data).slice(0, 300);
        } else if (typeof data === "string") detail = data;
        if (!detail) detail = rawText ? rawText.slice(0, 300) : `réponse vide${headers ? ` (en-têtes : ${headers})` : ""}`;
        const err = new Error(`Discord HTTP ${status}: ${detail}`);
        err.status = status;
        return err;
    }

    let httpValidated = false;
    /** Un appel qui ne répond jamais ne doit pas tout bloquer : au bout de `ms` on renvoie une erreur claire. */
    function withTimeout(fn, ms, label) {
        return new Promise((resolve, reject) => {
            let done = false;
            const timer = setTimeout(() => {
                if (done) return;
                done = true;
                reject(new Error(`${label} : pas de réponse après ${Math.round(ms / 1000)} s`));
            }, ms);
            Promise.resolve().then(fn).then(
                v => { if (!done) { done = true; clearTimeout(timer); resolve(v); } },
                e => { if (!done) { done = true; clearTimeout(timer); reject(e); } }
            );
        });
    }

    /** Vérifie que le module trouvé est bien le client HTTP de Discord (d'autres modules exposent les mêmes noms de méthodes). */
    async function validateHttp(http) {
        if (httpValidated) return true;
        try {
            const probe = await withTimeout(() => http.get({ url: "/users/@me" }), 10000, "vérification du module HTTP interne");
            if (probe && typeof probe === "object" && typeof probe.id === "string" && "avatar" in probe) { httpValidated = true; return true; }
        } catch (e) { /* module inutilisable */ }
        httpModule = null;
        return false;
    }

    async function request(method, path, body) {
        const http = findHttp();
        if (http && await validateHttp(http)) {
            try {
                lastTransport = "module interne";
                const res = await withTimeout(() => http[method.toLowerCase()]({ url: path, body }), 25000, `Discord (${method} ${path})`);
                if (res && typeof res === "object" && res.code && res.message && method !== "GET") throw httpError(res, res.status ?? 0);
                return res;
            } catch (e) {
                if (e instanceof TypeError || /Failed to fetch|Network Error|XHR error/i.test(String(e?.message))) {
                    httpModule = null; // module interne inutilisable -> fallback fetch + token
                } else {
                    throw e;
                }
            }
        }
        return rawFetch(method, path, body);
    }
    const get = (path) => request("GET", path);
    const patch = (path, body) => request("PATCH", path, body);

    /** Comment les appels à Discord passent (pour le diagnostic). */
    function mode() {
        const sp = getSuperProps();
        const via = httpValidated ? "module HTTP interne de Discord (vérifié)" : httpModule ? "module HTTP interne de Discord (pas encore vérifié)" : getToken() ? "fetch + token (repli)" : "AUCUN — token Discord introuvable";
        return `${via} · dernier transport : ${lastTransport || "aucun"} · X-Super-Properties : ${superPropsSource} (${sp.length} car.)`;
    }

    // ---- Diagnostic : essais bruts transport par transport (le token ne quitte jamais le client)
    function headerList(res) {
        try { const h = res?.headers; if (!h) return {}; return typeof h.entries === "function" ? Object.fromEntries(h.entries()) : { ...h }; } catch (e) { return {}; }
    }
    function summarizeResponse(res, text) {
        const h = headerList(res), pick = {};
        for (const k of ["content-type", "server", "cf-ray", "cf-mitigated", "retry-after", "x-ratelimit-remaining", "x-ratelimit-reset-after", "x-ratelimit-scope", "x-denied-reason", "x-trace-id", "x-script-name", "date"]) if (h[k] !== undefined) pick[k] = h[k];
        return { ok: !!res?.ok, status: res?.status ?? 0, statusText: res?.statusText ?? "", headers: pick, body: String(text ?? "").slice(0, 600), bodyLength: String(text ?? "").length };
    }
    const authHeaders = (extra = {}) => ({ Authorization: getToken() || "", "Content-Type": "application/json", Accept: "application/json", ...extra });
    const diag = {
        token() {
            const t = getToken();
            return t ? { found: true, length: t.length, parts: (t.match(/\./g) || []).length + 1, mfa: t.startsWith("mfa.") } : { found: false };
        },
        superProps() {
            const sp = getSuperProps();
            let decoded = null;
            try { decoded = JSON.parse(atob(sp)); } catch (e) { /* ignore */ }
            return { source: superPropsSource, length: sp.length, decoded };
        },
        async fetch(method, path, body, extraHeaders) {
            const res = await getBd().Net.fetch(`https://discord.com/api/v9${path}`, { method, headers: authHeaders(extraHeaders), body: body === undefined ? undefined : JSON.stringify(body) });
            return summarizeResponse(res, await res.text());
        },
        async wfetch(method, path, body, extraHeaders) {
            const res = await window.fetch(`https://discord.com/api/v9${path}`, { method, headers: authHeaders(extraHeaders), body: body === undefined ? undefined : JSON.stringify(body) });
            return summarizeResponse(res, await res.text());
        },
        xhr(method, path, body, extraHeaders) {
            return new Promise((resolve, reject) => {
                try {
                    const xhr = new XMLHttpRequest();
                    xhr.open(method, `https://discord.com/api/v9${path}`, true);
                    xhr.timeout = 15000;
                    const headers = authHeaders(extraHeaders);
                    for (const k in headers) xhr.setRequestHeader(k, headers[k]);
                    xhr.onload = () => {
                        const pick = {};
                        for (const line of (xhr.getAllResponseHeaders() || "").split(/\r?\n/)) { const i = line.indexOf(":"); if (i > 0) pick[line.slice(0, i).toLowerCase()] = line.slice(i + 1).trim(); }
                        resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status, statusText: xhr.statusText, headers: pick, body: String(xhr.responseText ?? "").slice(0, 600), bodyLength: (xhr.responseText ?? "").length });
                    };
                    xhr.onerror = () => reject(new Error("XMLHttpRequest : erreur réseau"));
                    xhr.ontimeout = () => reject(new Error("XMLHttpRequest : délai de 15 s dépassé"));
                    xhr.send(body === undefined ? null : JSON.stringify(body));
                } catch (e) { reject(e); }
            });
        },
        async module(method, path, body) {
            const http = findHttp();
            if (!http) return { skipped: "aucun module HTTP interne trouvé" };
            const valid = await validateHttp(http);
            if (!valid) return { skipped: "module trouvé mais non validé par GET /users/@me", keys: Object.keys(http).slice(0, 30) };
            try {
                const res = await http[method.toLowerCase()]({ url: path, body });
                return { ok: true, result: JSON.stringify(res).slice(0, 300), keys: Object.keys(http).slice(0, 30) };
            } catch (e) { return { ok: false, error: describe(e), keys: Object.keys(http).slice(0, 30) }; }
        },
        candidates() {
            const bd = getBd(), out = [];
            const seen = new Set();
            const note = (how, m) => {
                if (!m || seen.has(m)) return;
                seen.add(m);
                const keys = Object.keys(m).filter(k => typeof m[k] === "function").slice(0, 25);
                out.push({ how, keys, hasDel: typeof m.del === "function" });
            };
            try { note("byKeys(get,post,put,patch,del)", byKeys("get", "post", "put", "patch", "del")); } catch (e) { out.push({ how: "byKeys del", error: describe(e) }); }
            try { note("byKeys(get,post,put,patch,delete)", byKeys("get", "post", "put", "patch", "delete")); } catch (e) { out.push({ how: "byKeys delete", error: describe(e) }); }
            try { note("byKeys(_dispatcher)", byKeys("_dispatcher")); } catch (e) { /* ignore */ }
            return out;
        }
    };
    function diagInfo() {
        return { mode: mode(), token: diag.token(), superProps: diag.superProps(), ua: navigator.userAgent, candidates: diag.candidates() };
    }

    /** Ton utilisateur tel que Discord le connaît (GET /users/@me). */
    async function getUser() {
        const u = await get("/users/@me");
        if (!u || typeof u !== "object" || typeof u.id !== "string") throw new Error("Réponse inattendue de Discord pour /users/@me");
        return u;
    }

    /**
     * Met à jour ton client : après un changement fait « derrière son dos », Discord n'envoie pas
     * forcément l'événement à la session qui l'a demandé, et le client continue d'afficher l'ancienne pp.
     * On applique le même événement (USER_UPDATE) que ce que reçoivent tes autres sessions.
     */
    /** Le dispatcher de Discord (mémorisé une fois trouvé) : propriété `_dispatcher` d'un module, ou module Flux directement. */
    function discordDispatcher() {
        if (dispatcher) return dispatcher;
        try {
            const bd = getBd();
            const wp = bd?.Webpack;
            if (!wp) return null;
            const wrap = byKeys("_dispatcher");
            dispatcher = [wrap?._dispatcher, wrap, byKeys("dispatch", "subscribe", "register"), wp.getModule?.(m => m && typeof m.dispatch === "function" && typeof m.isDispatching === "function" && typeof m.register === "function")]
                .find(x => x && typeof x.dispatch === "function") ?? null;
        } catch (e) { dispatcher = null; }
        return dispatcher;
    }

    /**
     * Met à jour ton client : après un changement fait « derrière son dos », Discord n'envoie pas
     * forcément l'événement à la session qui a demandé le changement, et le client continue
     * d'afficher l'ancienne pp. On reproduit ce que fait le client lui-même après un
     * PATCH /users/@me : CURRENT_USER_UPDATE avec l'objet utilisateur brut (seuls les champs
     * présents sont fusionnés). USER_UPDATE, lui, est ignoré par le client pour ton propre compte.
     */
    function refreshLocalUser(user) {
        const bd = getBd();
        const stores = bd?.Webpack?.Stores;
        const me = stores?.UserStore?.getCurrentUser?.();
        if (!me || !user || (user.id && user.id !== me.id)) return { mutated: false, dispatched: false };
        const patch = {};
        for (const k of ["avatar", "avatar_decoration_data", "banner", "global_name", "username", "discriminator", "public_flags", "premium_type"]) if (k in user) patch[k] = user[k];
        if (!Object.keys(patch).length) return { mutated: false, dispatched: false };
        let dispatched = false;
        const d = discordDispatcher();
        if (d) {
            try { d.dispatch({ type: "CURRENT_USER_UPDATE", user: { id: me.id, ...patch } }); dispatched = true; } catch (e) { dispatched = false; }
        }
        let mutated = false, emitted = false;
        if (!dispatched) {
            // Sans dispatcher : on modifie l'enregistrement et on demande au store de prévenir ses abonnés
            try { Object.assign(me, patch); mutated = true; } catch (e) { /* enregistrement figé */ }
            try { if (typeof stores.UserStore.emitChange === "function") { stores.UserStore.emitChange(); emitted = true; } } catch (e) { /* optionnel */ }
        }
        return { mutated, dispatched, emitted };
    }
    /** Avatars de ton compte actuellement présents dans l'interface (hash extraits des <img>), et hash en cache. */
    function uiAvatarHashes() {
        try {
            const me = getBd()?.Webpack?.Stores?.UserStore?.getCurrentUser?.();
            if (!me?.id) return { error: "pas d'utilisateur courant" };
            const marker = `/avatars/${me.id}/`;
            const found = new Set();
            let count = 0;
            for (const el of document.querySelectorAll(`img[src*="${marker}"], img[srcset*="${marker}"], [style*="${marker}"]`)) {
                count++;
                const text = `${el.getAttribute("src") ?? ""} ${el.getAttribute("srcset") ?? ""} ${el.getAttribute("style") ?? ""}`;
                for (const part of text.split(marker).slice(1)) {
                    const match = part.match(/^((?:a_)?[a-f0-9]{32})/);
                    if (match) found.add(match[1]);
                }
            }
            return { cached: me.avatar ?? null, displayed: [...found], elements: count };
        } catch (e) { return { error: describe(e) }; }
    }
    /** Avatar affiché par ton client (hash), tel qu'il est en cache. */
    function localAvatarHash() {
        try { return getBd()?.Webpack?.Stores?.UserStore?.getCurrentUser?.()?.avatar ?? null; } catch (e) { return null; }
    }
    /** Test d'écriture sans effet : réécrit la bio actuelle à l'identique. Renvoie une erreur claire si Discord refuse. */
    async function writeTest() {
        const bio = (await getMyProfile()).bio ?? "";
        await patch("/users/@me/profile", { bio: Core.checkBio(bio) });
        return bio.length;
    }

    // ---- Helpers haut niveau
    /** Bio telle que ton client l'affiche (cache du client), ou null. */
    function cachedProfileBio() {
        try {
            const bd = getBd();
            const me = bd?.Webpack?.Stores?.UserStore?.getCurrentUser?.();
            return me ? (bd.Webpack.Stores.UserProfileStore?.getUserProfile?.(me.id)?.bio ?? null) : null;
        } catch (e) { return null; }
    }
    /**
     * Base à utiliser pour réécrire la bio : celle de l'API, sauf si elle a perdu du texte que ton
     * client connaît encore — auquel cas on garde la plus longue. On ne raccourcit jamais ta bio.
     */
    function mergeBios(apiBio, clientBio) {
        const apiText = apiBio === null ? null : bioText(apiBio);
        const clientText = clientBio === null ? null : bioText(clientBio);
        let bio = apiBio ?? clientBio ?? "";
        if (apiBio !== null && clientText && (!apiText || (clientText.length > apiText.length && !clientText.startsWith(apiText)))) bio = clientBio;
        return { bio, apiTextLength: apiText?.length ?? null, clientTextLength: clientText?.length ?? null, usedClient: bio === clientBio && apiBio !== null, apiBio };
    }
    async function getMyProfile() {
        let apiBio = null, apiError = null;
        // GET /users/@me/profile peut être refusé : on retente avec le vrai identifiant
        const bd = getBd();
        let meId = null;
        try { meId = bd?.Webpack?.Stores?.UserStore?.getCurrentUser?.()?.id ?? null; } catch (e) { /* ignore */ }
        let premiumType = null, userProfile = null;
        for (const path of ["/users/@me/profile", ...(meId ? [`/users/${meId}/profile`] : [])]) {
            try {
                const p = await get(path);
                // Selon la version de l'API, la bio est en haut de la réponse, ou sous `user_profile`, `profile` ou `profile_api`.
                let found;
                for (const c of [p, p?.user_profile, p?.profile, p?.profile_api]) {
                    if (c && typeof c === "object" && "bio" in c) { found = c.bio; break; }
                }
                premiumType = p?.premium_type ?? p?.user?.premium_type ?? premiumType;
                userProfile = p?.user_profile ?? p?.profile ?? userProfile;
                if (found !== undefined) { apiBio = String(found ?? ""); apiError = null; break; }
                apiError = `réponse de ${path} sans champ bio (clés : ${p && typeof p === "object" ? Object.keys(p).slice(0, 8).join(",") : typeof p})`;
            } catch (e) { apiError = `${path} : ${describe(e)}`; }
        }
        const merged = mergeBios(apiBio, cachedProfileBio());
        merged.apiError = apiError;
        merged.premiumType = premiumType;
        merged.userProfile = userProfile ? { banner: userProfile.banner ?? null, theme_colors: userProfile.theme_colors ?? null, accent_color: userProfile.accent_color ?? null, pronouns: userProfile.pronouns ?? null } : null;
        return merged;
    }

    async function getCustomStatus() {
        const bd = getBd();
        const result = { text: "", emoji: null };
        const me = bd?.Webpack?.Stores?.UserStore?.getCurrentUser?.();
        const presence = bd?.Webpack?.Stores?.PresenceStore;
        const activity = me && presence ? presence.getActivities(me.id)?.find(a => a.id === "custom" || a.name === "Custom Status") : null;
        if (activity) {
            result.text = activity.state ?? "";
            result.emoji = activity.emoji ? { id: activity.emoji.id ?? null, name: activity.emoji.name ?? null } : null;
            return result;
        }
        try {
            const s = await get("/users/@me/settings");
            const cs = s?.custom_status;
            if (cs) {
                result.text = cs.text ?? "";
                result.emoji = cs.emoji ? { id: cs.emoji.id ?? null, name: cs.emoji.name ?? null } : null;
            }
        } catch (e) { /* ignore */ }
        return result;
    }

    async function setCustomStatus(text, emoji) {
        const e = emoji && (emoji.id || emoji.name) ? emoji : null;
        const clean = String(text ?? "");
        if (!clean && !e) {
            await patch("/users/@me/settings", { custom_status: null });
            return;
        }
        try {
            await patch("/users/@me/settings", { custom_status: { text: clean, emoji_id: e?.id ?? null, emoji_name: e?.name ?? null } });
        } catch (err) {
            await patch("/users/@me/settings", { custom_status: { text: clean, emoji: e } }); // ancien format
        }
    }

    /**
     * « fetchProfile » du client (module UserProfileModalActionCreators) : la fonction qui
     * re-télécharge une fiche et range la réponse dans UserProfileStore. Sa clé d'export est
     * minifiée (différente à chaque version de Discord) : on la reconnaît à son code, qui est le
     * seul à dispatch USER_PROFILE_FETCH_START puis USER_PROFILE_FETCH_SUCCESS.
     */
    function findFetchProfile() {
        if (fetchProfileFn) return fetchProfileFn;
        const bd = getBd();
        const wp = bd?.Webpack;
        if (!wp) return null;
        const isFetcher = v => {
            if (typeof v !== "function") return false;
            try { const src = Function.prototype.toString.call(v); return src.includes("USER_PROFILE_FETCH_START") && src.includes("USER_PROFILE_FETCH_SUCCESS") && src.includes("USER_PROFILE("); }
            catch (e) { return false; }
        };
        const candidates = [];
        const scan = m => {
            if (!m || (typeof m !== "object" && typeof m !== "function")) return;
            for (const v of Object.values(m)) if (isFetcher(v)) { candidates.push(m); return; }
        };
        // 1) ciblage : le module nommé « UserProfileModalActionCreators », comme le repère YABDP4Nitro
        for (const make of [() => wp.Filters?.bySource?.("UserProfileModalActionCreators"), () => wp.Filters?.byStrings?.("USER_PROFILE_FETCH_START", "USER_PROFILE_FETCH_SUCCESS"), () => wp.Filters?.byKeys?.("fetchProfile"), () => wp.Filters?.byKeys?.("fetchUserProfile")]) {
            try { const filter = make(); if (typeof filter === "function") scan(wp.getModule?.(filter, { searchExports: true })); } catch (e) { /* ignore */ }
        }
        // 2) balayage de tous les modules (une seule fois) — ne dépend d'aucun filtre de BetterDiscord
        if (!candidates.length) {
            const anyFetcher = m => { for (const v of Object.values(m ?? {})) if (isFetcher(v)) return true; return false; };
            try {
                const all = typeof wp.getModules === "function" ? wp.getModules(m => true) : (typeof wp.getAllModules === "function" ? wp.getAllModules() : []);
                for (const m of all) { scan(m); if (candidates.length) break; }
            } catch (e) { /* ignore */ }
            if (!candidates.length) { try { scan(wp.getModule?.(anyFetcher)); } catch (e) { /* ignore */ } }
            if (!candidates.length) { try { scan(wp.findModule?.(anyFetcher)); } catch (e) { /* ignore */ } }
        }
        for (const m of candidates) for (const v of Object.values(m)) if (isFetcher(v)) { fetchProfileFn = v; return v; }
        return null;
    }

    /**
     * Met à jour dans ton client le profil qu'il garde en cache (UserProfileStore), pour que ta
     * fiche affiche tout de suite la nouvelle pp. La couleur de ta bannière vient de ce cache :
     * `themeColors[0] ?? accentColor`, et YABDP4Nitro recalcule `themeColors` à partir de la bio
     * de ce cache à chaque affichage. Or ton client ne re-télécharge pas ta fiche après une écriture
     * faite par le plugin (et il la garde même d'une session à l'autre) : sans cette mise à jour,
     * ta fiche continuait d'afficher les couleurs de la pp précédente.
     *  1) on corrige l'enregistrement sur place et on prévient l'interface (sans attendre le réseau) ;
     *  2) on re-télécharge la fiche comme à l'ouverture de ton profil ;
     *  3) on réimpose l'état réel si le re-téléchargement a échoué.
     * themeColors : undefined = ne pas y toucher, null = retirer, [primaire, accent] = définir.
     */
    async function refreshMyProfileCache(opts = null) {
        const bd = getBd();
        const stores = bd?.Webpack?.Stores;
        const me = stores?.UserStore?.getCurrentUser?.();
        if (!me) return { refreshed: false, updatedCache: false, emitted: false, fetcher: null, view: null };
        const cfg = typeof opts === "number" ? { accentColor: opts } : (opts && typeof opts === "object" ? opts : {});
        const bio = typeof cfg.bio === "string" ? cfg.bio : null;
        const accentColor = typeof cfg.accentColor === "number" ? cfg.accentColor : null;
        const themeColors = cfg.themeColors;
        const res = { refreshed: false, updatedCache: false, emitted: false, fetcher: null, fetchError: null, view: null };
        const ups = stores?.UserProfileStore;
        const sameInts = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
        const apply = () => {
            try {
                const cached = ups?.getUserProfile?.(me.id);
                if (!cached || typeof cached !== "object") return;
                if (bio !== null && cached.bio !== bio) { cached.bio = bio; res.updatedCache = true; }
                if (accentColor !== null && cached.accentColor !== accentColor) { cached.accentColor = accentColor; res.updatedCache = true; }
                if (themeColors !== undefined && !sameInts(cached.themeColors, themeColors)) { cached.themeColors = themeColors; res.updatedCache = true; }
                const colors = Core.existingColors(cached.bio ?? "");
                const hex = n => "#" + Number(n).toString(16).padStart(6, "0");
                res.view = { colors: colors ? colors.join("/") : null, accentColor: typeof cached.accentColor === "number" ? hex(cached.accentColor) : (cached.accentColor ?? null), themeColors: Array.isArray(cached.themeColors) ? cached.themeColors.map(hex).join("/") : (cached.themeColors ?? null), premiumType: cached.premiumType ?? null };
            } catch (e) { /* optionnel */ }
            try {
                if (typeof ups?.emitChange === "function") { ups.emitChange(); res.emitted = true; }
            } catch (e) { /* optionnel */ }
        };
        apply();
        const fetcher = findFetchProfile();
        if (fetcher) {
            res.fetcher = "fetchProfile";
            try {
                await withTimeout(() => fetcher(me.id), 10000, "re-téléchargement de ta fiche par ton client");
                res.refreshed = true;
            } catch (e) { res.fetchError = describe(e); }
            apply();
        }
        return res;
    }

    /** Message lisible pour n'importe quelle erreur (Error, objet du module HTTP interne, chaîne…) — ne lève jamais. */
    function describe(err) {
        try {
            if (!err) return "Erreur inconnue";
            if (typeof err === "string") return err;
            if (err.body && typeof err.body === "object") return httpError(err.body, err.status ?? "?").message; // module HTTP interne
            if (err.message) return String(err.message);
            if (err.msg) return String(err.msg);
            try { return JSON.stringify(err).slice(0, 200); } catch (e) { return String(err); }
        } catch (e) { return "Erreur inconnue"; }
    }

    // ---- Imgur
    // Identifiant public utilisé par le site imgur.com lui-même pour ses envois anonymes. Imgur ne délivre
    // plus de Client-ID aux particuliers (inscriptions closes en 2025) : sans identifiant personnel, on
    // l'utilise pour l'« envoi direct » (optionnel, désactivable). Ce n'est pas une méthode officielle.
    const IMGUR_WEB_CLIENT_ID = "546c25a59c58ad7";
    async function imgurUpload(clientId, blob) {
        if (!clientId) throw new Error("Client-ID Imgur manquant");
        const bd = getBd();
        const image = await Browser.blobToBase64(blob);
        const res = await withTimeout(() => bd.Net.fetch("https://api.imgur.com/3/image", {
            method: "POST",
            headers: { Authorization: `Client-ID ${clientId.trim()}`, "Content-Type": "application/json" },
            body: JSON.stringify({ image, type: "base64" })
        }), 60000, "Imgur (envoi)");
        let json;
        try { json = await res.json(); } catch (e) { json = null; }
        if (!res.ok || !json?.success) throw new Error(`Imgur ${res.status}: ${json?.data?.error || "échec de l'upload"}`);
        return { hash: json.data.id, link: json.data.link, deletehash: json.data.deletehash };
    }
    /** Supprime une image envoyée par le plugin (les images anonymes se suppriment avec leur deletehash). */
    async function imgurDelete(clientId, deletehash) {
        const bd = getBd();
        await withTimeout(() => bd.Net.fetch(`https://api.imgur.com/3/image/${encodeURIComponent(deletehash)}`, {
            method: "DELETE", headers: { Authorization: `Client-ID ${clientId}`, Accept: "application/json" }
        }), 15000, "Imgur (suppression)");
    }

    let catalogPromise;
    function loadCatalog() {
        if (!catalogPromise) catalogPromise = (async () => {
            const response = await getBd().Net.fetch("https://raw.githubusercontent.com/aamiaa/discord-api-diff/refs/heads/main/collectibles.json", { timeout: 20000 });
            if (!response.ok) throw new Error("Catalogue indisponible");
            const items = Core.catalogItems(await response.json());
            if (!items.length) throw new Error("Catalogue vide");
            return items;
        })().catch(error => { catalogPromise = null; throw error; });
        return catalogPromise;
    }

    return { loadCatalog, get, patch, getUser, getMyProfile, getCustomStatus, setCustomStatus, refreshMyProfileCache, refreshLocalUser, findFetchProfile, discordDispatcher, localAvatarHash, uiAvatarHashes, imgurUpload, imgurDelete, IMGUR_WEB_CLIENT_ID, describe, mode, writeTest, diag, diagInfo, getSuperProps, withTimeout, lastError: () => lastError };
})();

// ===========================================================================
//  PLUGIN
// ===========================================================================
const PLUGIN_NAME = "ProfileRotator";
const PLUGIN_VERSION = "0.6.1";
/** Texte de la bio sans les codes 3y3 de thème, bannière, décoration et effet. */
const bioText = bio => Core.stripPayloads(String(bio ?? ""), ["colors", "banner", "decoration", "effect"]).trim();
const BANNER_MODES = [["paired", "Une bannière par pp (avec une bannière globale en secours)"], ["global", "Une bannière globale pour toutes les pps"], ["rotation", "Rotation indépendante des bannières"], ["none", "Pas de bannière"]];
const DEFAULT_SETTINGS = {
    enabled: true,
    time: "00:00",
    order: "sequential",
    avatarReal: true,
    avatar3y3: false,
    colorsEnabled: true,
    accentColorReal: true,
    colorStyle: "vibrant",
    colorSource: "avatar",
    bannerMode: "paired",
    bannerOrder: "sequential",
    imgurClientId: "",
    avatarSize: 1024,
    startupDiag: false, // tests de communication au démarrage (dépannage : le passer à true dans ProfileRotator.config.json)
    directUpload: true, // envoyer soi-même les fichiers sur Imgur (anonyme) au lieu de coller un lien
};
const freshTrack = () => ({ activeIndex: null, activeSinceMs: null, attempts: {}, nextAttemptAt: null });
const MAX_ATTEMPTS = 6;
/** Délai avant un nouvel essai après un échec (Discord limite la fréquence de changement d'avatar). */
const backoffMinutes = n => Math.min(60, 5 * 2 ** Math.max(0, n - 1));
const DEFAULT_STATE = { ...freshTrack(), lastRunAt: null, banner: freshTrack() };

const CSS = `
.pr-root { color: var(--text-normal); display: flex; flex-direction: column; gap: 12px; }
.pr-h { font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--text-muted); margin: 4px 0 6px; }
.pr-box { background: var(--background-secondary-alt); border-radius: 10px; padding: 12px 14px; display: flex; flex-direction: column; gap: 8px; border: 1px solid rgba(255,255,255,.05); }
.pr-box-title { font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--text-muted); margin-bottom: 2px; }
.pr-row { display: flex; align-items: center; gap: 10px; padding: 5px 0; color: var(--text-normal); font-size: 14px; flex-wrap: wrap; }
.pr-box > .pr-row + .pr-row { border-top: 1px solid rgba(255,255,255,.05); padding-top: 9px; }
.pr-row > label { flex: 1 1 200px; }
.pr-row > label:first-child { flex: 1 1 200px; }
.pr-muted { color: var(--text-muted); font-size: 12px; line-height: 1.4; }
.pr-status { font-size: 12px; color: var(--text-muted); line-height: 1.5; padding: 8px 10px; border-radius: 8px; background: var(--background-secondary-alt); }
.pr-ok { color: var(--text-positive); }
.pr-err { color: var(--text-danger); }
.pr-status.pr-ok { border-left: 3px solid var(--text-positive); }
.pr-status.pr-err { border-left: 3px solid var(--text-danger); }
.pr-tabs { display: flex; gap: 6px; border-bottom: 1px solid rgba(255,255,255,.08); padding-bottom: 8px; }
.pr-tab { appearance: none; border: 0; background: transparent; color: var(--text-muted); font-size: 13px; font-weight: 600; padding: 7px 14px; border-radius: 6px; cursor: pointer; transition: background .12s, color .12s; font-family: inherit; }
.pr-tab:hover { background: rgba(255,255,255,.06); color: var(--text-normal); }
.pr-tab.active { background: var(--brand-experiment, #5865f2); color: #fff; }
.pr-badge { display: inline-block; font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 10px; background: rgba(88,101,242,.22); color: #99a5ff; margin-left: 6px; vertical-align: middle; text-transform: uppercase; letter-spacing: .03em; }
.pr-badge.ok { background: rgba(87,242,135,.16); color: var(--text-positive); }
.pr-modal-bg { position: fixed; inset: 0; z-index: 10000; background: rgba(0,0,0,.76); display: flex; align-items: center; justify-content: center; padding: 16px; backdrop-filter: blur(2px); }
.pr-crop { width: 100%; max-width: 520px; padding: 16px 18px; border-radius: 12px; background: var(--background-secondary-alt, #2b2d31); color: var(--text-normal); box-shadow: 0 12px 40px rgba(0,0,0,.55); border: 1px solid rgba(255,255,255,.08); display: flex; flex-direction: column; gap: 10px; }
.pr-crop-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.pr-crop-title { font-size: 14px; font-weight: 700; color: var(--text-normal); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pr-crop-wrap { display: flex; justify-content: center; padding: 14px 8px; background: var(--background-primary, #1e1f22); border-radius: 8px; }
.pr-crop-frame { position: relative; overflow: hidden; border-radius: 50%; border: 3px solid var(--background-floating, #111); touch-action: none; cursor: grab; background: var(--background-secondary); box-sizing: content-box; }
.pr-crop-frame.banner { border-radius: 8px; }
.pr-crop-frame:active { cursor: grabbing; }
.pr-crop-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding-top: 6px; border-top: 1px solid rgba(255,255,255,.06); }
.pr-diag { background: var(--background-primary, #1e1f22); color: var(--text-normal); padding: 10px 12px; border-radius: 8px; font-size: 12px; line-height: 1.5; white-space: pre-wrap; user-select: text; margin: 4px 0; max-height: 320px; overflow: auto; }
.pr-file { display: none; }
.pr-drop { border-radius: 10px; transition: background .15s, border-color .15s; }
.pr-drop.over { background: rgba(88,101,242,.12); }
.pr-drop-bar { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; border: 1px dashed rgba(255,255,255,.16); background: rgba(255,255,255,.02); margin-bottom: 10px; flex-wrap: wrap; }
.pr-drop.over .pr-drop-bar { border-color: var(--brand-experiment, #5865f2); background: rgba(88,101,242,.14); }
.pr-entry, .pr-preview { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; border-radius: 10px; background: var(--background-secondary-alt); margin-bottom: 8px; color: var(--text-normal); border: 1px solid rgba(255,255,255,.05); }
.pr-entry-top { display: flex; align-items: center; gap: 10px; }
.pr-entry-sub { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px 10px; padding-top: 7px; border-top: 1px solid rgba(255,255,255,.05); }
.pr-style { display: grid; grid-template-columns: minmax(0,1fr); gap: 9px; padding-top: 8px; border-top: 1px solid var(--background-modifier-accent, #41434a); }
.pr-style-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
.pr-style button:not(.bd-button) { font: inherit; color: inherit; border-radius: 6px; padding: 6px; cursor: pointer; min-width: 0; background: var(--background-secondary, #2b2d31); border: 1px solid transparent; }
.pr-style button:not(.bd-button):hover { background: var(--background-modifier-hover, #393b42); }
.pr-style button[aria-pressed=true] { border-color: #8591ff; background: rgba(88,101,242,.21); }
.pr-style button:focus-visible { outline: 2px solid #8591ff; outline-offset: -2px; }
.pr-style button:disabled { cursor: default; opacity: .5; }
.pr-style small { display: block; font-size: 12px; line-height: 18px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.pr-style-tabs small, .pr-gallery small { color: var(--text-muted); }
.pr-gallery { display: grid; grid-template-columns: repeat(auto-fill,minmax(95px,1fr)); gap: 5px; max-height: 245px; overflow: auto; overscroll-behavior: contain; }
.pr-sample { display: block; position: relative; margin: auto; width: 76px; height: 76px; }
.pr-sample small { line-height: 76px; }
.pr-sample img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; }
.pr-sample img.pr-face { inset: 9%; width: 82%; height: 82%; border-radius: 50%; object-fit: cover; }
.pr-style .pr-row strong { margin-right: auto; font-variant-numeric: tabular-nums; }
.pr-entry.dragging { opacity: .4; }
.pr-entry.active { border-color: var(--brand-experiment-400, #5865f2); box-shadow: inset 0 0 0 1px rgba(88,101,242,.35); }
.pr-idx { width: 18px; text-align: center; color: var(--text-muted); flex: none; font-size: 12px; }
.pr-handle { cursor: grab; user-select: none; width: 16px; opacity: .7; }
.pr-handle:hover { opacity: 1; }
.pr-handle:active { cursor: grabbing; }
.pr-thumb { width: 46px; height: 46px; border-radius: 50%; object-fit: cover; background: var(--background-secondary); flex: none; }
.pr-thumb.banner { width: 92px; height: 37px; border-radius: 6px; }
.pr-thumb.lg { width: 64px; height: 64px; }
.pr-name { flex: 1 1 120px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; font-weight: 600; }
.pr-name .pr-muted { font-weight: 400; }
.pr-sw { display: inline-flex; border-radius: 12px; overflow: hidden; border: 2px solid var(--background-floating); flex: none; }
.pr-sw i { display: block; width: 16px; height: 16px; }
.pr-btns { display: flex; gap: 4px; flex: none; flex-wrap: wrap; align-items: center; }
.pr-dur { display: inline-flex; align-items: center; gap: 4px; flex: none; color: var(--text-muted); font-size: 12px; }
.pr-dur input { width: 46px; }
.pr-colors { display: inline-flex; align-items: center; gap: 4px; flex: none; }
.pr-colors input[type=color] { width: 24px; height: 24px; padding: 0; border: 2px solid var(--background-floating); border-radius: 50%; background: none; cursor: pointer; }
.pr-links { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding-top: 6px; border-top: 1px solid rgba(255,255,255,.05); }
.pr-links input[type=text] { flex: 1 1 200px; }
.pr-linkbox { display: flex; gap: 6px; align-items: center; }
.pr-linkbox textarea { flex: 1; resize: vertical; min-height: 32px; font-family: inherit; }
input[type=time].bd-text-input { width: 90px; }
input[type=number].bd-text-input { width: 56px; }
.pr-card { position: relative; height: 140px; border-radius: 10px; overflow: hidden; color: #fff; box-shadow: 0 2px 10px rgba(0,0,0,.22); }
.pr-card-banner { height: 80px; background-size: cover; background-position: center; background-color: var(--background-secondary); }
.pr-card-avatar { position: absolute; left: 16px; top: 48px; width: 64px; height: 64px; border-radius: 50%; object-fit: cover; border: 5px solid var(--background-secondary-alt); background: var(--background-secondary-alt); box-sizing: content-box; }
.pr-card-name { position: absolute; left: 98px; top: 64px; font-size: 16px; font-weight: 700; text-shadow: 0 1px 2px rgba(0,0,0,.45); }
.pr-card-bio { position: absolute; left: 98px; top: 88px; font-size: 12px; opacity: .88; }
.pr-card-sw { position: absolute; right: 10px; bottom: 10px; display: inline-flex; border-radius: 12px; overflow: hidden; border: 2px solid rgba(255,255,255,.6); }
.pr-card-sw span { display: block; width: 16px; height: 16px; }
.pr-topbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border-radius: 8px; background: var(--background-secondary-alt); flex-wrap: wrap; }
.pr-empty { text-align: center; padding: 22px 12px; color: var(--text-muted); font-size: 13px; border-radius: 8px; background: rgba(255,255,255,.02); }
`;

/** Image stockée : { kind: "file", key, hash?, colors? } ou { kind: "imgur", hash, link, colors? } */
const isFileAsset = a => a?.kind === "file" && !!a.key;

class ProfileRotator {
    constructor() {
        this.settings = { ...DEFAULT_SETTINGS };
        this.state = JSON.parse(JSON.stringify(DEFAULT_STATE));
        this.entries = [];
        this.banners = [];
        this.globalBanner = null;
        this.timers = { interval: null, timeout: null };
        this.queue = Promise.resolve();
        this.listeners = new Set();
        this.lastResult = { avatar: null, banner: null };
        this.load();
    }

    static Core = Core;
    static Api = Api;

    /** Le panneau de réglages s'abonne pour se rafraîchir après une rotation automatique. */
    subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
    notify() { for (const fn of this.listeners) { try { fn(); } catch (e) { /* une vue ne doit jamais casser le plugin */ } } }

    // ---- Persistance
    get bd() { return BdApi; }
    data(key, fallback) {
        const v = this.bd.Data.load(PLUGIN_NAME, key);
        return v === undefined || v === null ? fallback : v;
    }
    save(key, value) { this.bd.Data.save(PLUGIN_NAME, key, value); }
    load() {
        this.settings = { ...DEFAULT_SETTINGS, ...this.data("settings", {}) };
        if (!BANNER_MODES.some(([v]) => v === this.settings.bannerMode)) this.settings.bannerMode = "paired";
        this.state = { ...JSON.parse(JSON.stringify(DEFAULT_STATE)), ...this.data("state", {}) };
        this.state.banner = { ...freshTrack(), ...(this.state.banner ?? {}) };
        const minutes = Core.parseHHMM(this.settings.time);
        // Migration : les versions précédentes mémorisaient un numéro de créneau (calculé avec
        // l'heure de l'époque) ; on le remplace par l'instant réel de prise de service.
        const migrate = (st, realMomentMs) => {
            if (typeof st.activeSinceMs !== "number") {
                st.activeSinceMs = typeof realMomentMs === "number" ? realMomentMs
                    : typeof st.activeSinceSlot === "number" ? Core.slotStart(st.activeSinceSlot, minutes).getTime() : null;
            }
            delete st.activeSinceSlot;
            delete st.lastSlot;
            delete st.lastIndex;
        };
        migrate(this.state, typeof this.state.lastRunAt === "number" ? this.state.lastRunAt : undefined);
        migrate(this.state.banner);
        this.entries = (this.data("entries", []) || []).map(e => this.normalizeEntry(e));
        this.banners = (this.data("banners", []) || []).map(b => this.normalizeBanner(b));
        this.globalBanner = this.data("globalBanner", null);
        this.lastResult = { avatar: null, banner: null, ...(this.data("lastResult", {}) ?? {}) };
        this.saveState();
    }
    normalizeEntry(e) {
        e.id = e.id || Browser.uid();
        e.duration = this.clampDuration(e.duration);
        e.avatarHash = e.avatarHash || null;
        if (e.avatar?.key && !e.avatar.kind) e.avatar.kind = "file";
        if (e.avatar?.colors) e.avatar.colors = { ...e.avatar.colors, auto: e.avatar.colors.auto !== false };
        if (e.banner && !e.banner.kind) e.banner = { ...e.banner, kind: "file" };
        return e;
    }
    normalizeBanner(b) {
        b.id = b.id || Browser.uid();
        b.duration = this.clampDuration(b.duration);
        if (b.asset && !b.asset.kind) b.asset = { ...b.asset, kind: "file" };
        return b;
    }
    clampDuration(v) { const n = Math.floor(+v); return n >= 1 && n <= 365 ? n : 1; }
    saveSettings() { this.save("settings", this.settings); }
    saveState() { this.save("state", this.state); }
    saveEntries() {
        this.save("entries", this.entries);
        this.save("banners", this.banners);
        this.save("globalBanner", this.globalBanner);
    }

    // ---- Journalisation d'erreurs (BD 1.14 utilise Logger.error, pas Logger.err)
    logErr(...args) {
        try {
            const l = this.bd?.Logger;
            (l?.error ?? l?.err ?? console.error).call(l ?? console, PLUGIN_NAME, ...args);
        } catch (e) { /* ignore */ }
    }

    // ---- Cycle de vie
    start() {
        this.stopped = false;
        this.watchAvatar();
        this.bd.DOM.addStyle(PLUGIN_NAME, CSS);
        this.schedule();
        this.bd.Logger.log(PLUGIN_NAME, `démarré — ${this.entries.length} pp, ${this.banners.length} bannière(s), changement à ${this.settings.time}`);
        if (!this.settings.avatar3y3) setTimeout(() => this.clearStatus3y3().catch(e => this.logErr("nettoyage statut 3y3:", e)), 4000);
        if (this.settings.startupDiag !== false) setTimeout(() => this.runStartupDiagnostic().catch(e => this.logErr(e)), 5000);
        // Photo de l'état au démarrage (lecture seule : 1 requête) — utile pour vérifier ce que Discord et ton client affichent
        this.timers.snapshot = setTimeout(() => this.snapshot().catch(e => this.logErr(e)), 12000);
        // Ton client garde ta fiche en cache d'une session à l'autre : si la rotation a eu lieu pendant qu'il
        // était fermé, il affiche encore l'ancienne pp. On la fait re-télécharger (1 lecture, aucune écriture).
        this.timers.resync = setTimeout(() => this.runExclusive(() => this.resyncClientProfile()).catch(e => this.logErr(e)), 6000);
    }
    /** Ce que ton client garde en cache pour ta fiche (lecture seule) : bio, couleur de bannière, couleurs du thème. */
    clientProfileView() {
        try {
            const stores = this.bd?.Webpack?.Stores;
            const me = stores?.UserStore?.getCurrentUser?.();
            const cached = me ? stores?.UserProfileStore?.getUserProfile?.(me.id) : null;
            if (!cached) return null;
            const hex = n => typeof n === "number" ? "#" + n.toString(16).padStart(6, "0") : (n ?? null);
            return {
                bioLength: (cached.bio ?? "").length, colors: Core.existingColors(cached.bio ?? ""), accentColor: cached.accentColor ?? null,
                themeColors: Array.isArray(cached.themeColors) ? cached.themeColors.map(hex) : (cached.themeColors ?? null),
                premiumType: cached.premiumType ?? null, fetchAgeMs: cached.fetchEndedAt ? Date.now() - cached.fetchEndedAt : null
            };
        } catch (e) { return null; }
    }
    // Un événement tardif peut rétablir l'ancienne pp après CURRENT_USER_UPDATE.
    // Ne corriger que le cache, sur confirmation du serveur et pour le même compte.
    async syncAvatarCache(source) {
        const expected = this.state.lastAvatarHash;
        const local = Api.localAvatarHash();
        if (this.stopped || !this.settings.avatarReal || !expected || local === expected) return;
        const me = this.bd.Webpack?.Stores?.UserStore?.getCurrentUser?.();
        if (!me?.id) return;
        const user = await Api.getUser().catch(() => null);
        if (!user || this.stopped || user.id !== me.id || this.state.lastAvatarHash !== expected ||
            Api.localAvatarHash() !== local || user.avatar !== expected) return;
        Api.refreshLocalUser({ id: user.id, avatar: user.avatar });
        await new Promise(resolve => setTimeout(resolve, 300));
        const ui = Api.uiAvatarHashes();
        const short = hash => hash?.slice(0, 6) || "aucun";
        this.trace("pp", source, `Discord ${short(expected)} · client ${short(local)} → ${short(ui.cached)} · écran ${ui.displayed?.map(short).join(", ") || "—"}`);
    }

    watchAvatar() {
        const store = this.bd.Webpack?.Stores?.UserStore;
        if (!store?.addChangeListener || !store.removeChangeListener) return;
        let observed = Api.localAvatarHash();
        const onChange = () => {
            const current = Api.localAvatarHash();
            if (current === observed) return;
            observed = current;
            clearTimeout(this.timers.avatar);
            if (!this.state.lastAvatarHash || current === this.state.lastAvatarHash) return;
            this.timers.avatar = setTimeout(() => {
                this.runExclusive(() => this.syncAvatarCache("changement tardif")).catch(e => this.logErr(e));
            }, 1500);
        };
        store.addChangeListener(onChange);
        this.unwatchAvatar = () => store.removeChangeListener(onChange);
    }

    /** Re-télécharge ta fiche dans ton client (et corrige son cache si le téléchargement échoue). Renvoie un bilan. */
    async resyncClientProfile() {
        const before = this.clientProfileView();
        let patch = {};
        try {
            const p = await Api.getMyProfile();
            const pair = Core.existingColors(p.apiBio ?? p.bio ?? ""); // la bio telle que Discord la stocke (pas celle, éventuellement ancienne, de ton client)
            const up = p.userProfile;
            patch = {
                bio: p.apiBio ?? null,
                accentColor: up && typeof up.accent_color === "number" ? up.accent_color : undefined,
                themeColors: pair ? pair.map(Core.hexToInt) : (up ? (up.theme_colors ?? null) : undefined)
            };
        } catch (e) { /* sans relecture : simple re-téléchargement */ }
        const res = await Api.refreshMyProfileCache(patch);
        await this.syncAvatarCache("démarrage");
        const say = v => v ? `bio ${v.colors ? v.colors.join("/") : "sans couleurs"} · accent ${v.accentColor ?? "aucun"} · thème ${v.themeColors ?? "aucun"}${v.fetchAgeMs != null ? ` · fiche téléchargée il y a ${Math.round(v.fetchAgeMs / 1000)} s` : ""}` : "pas de fiche en cache";
        this.trace("cache", "démarrage", `avant : ${say(before)} → retéléchargé:${res.refreshed ? "oui" : "non"}${res.fetcher ? "" : " (fonction introuvable)"}${res.fetchError ? " · " + res.fetchError : ""} · corrigé:${res.updatedCache ? "oui" : "non"} → ${say(this.clientProfileView())}`);
        return res;
    }

    /** État courant persisté dans le fichier de données (aucune écriture sur Discord). */
    async snapshot() {
        const snap = { at: Date.now(), version: PLUGIN_VERSION };
        try {
            const p = await Api.getMyProfile();
            const bio = p.bio ?? "";
            const text = bioText(bio);
            const bk = this.data("bioBackup", null);
            if (text && (!bk?.text || text.length >= bk.text.length)) this.save("bioBackup", { text, at: Date.now() });
            snap.bio = { textLength: p.apiTextLength, clientTextLength: p.clientTextLength, usedClient: p.usedClient, textPreview: text.slice(0, 80), colors: !!Core.existingColors(bio), serverColors: Core.existingColors(bio), banner: Core.existingBannerHash(bio), backupLength: (this.data("bioBackup", null)?.text ?? "").length, apiError: p.apiError ?? null, serverBio: p.apiBio ?? null, premiumType: p.premiumType ?? null, userProfile: p.userProfile ?? null };
        } catch (e) { snap.bio = { error: Api.describe(e) }; }
        try {
            const me = await Api.getUser();
            const ui = Api.uiAvatarHashes();
            snap.avatar = { server: me.avatar, client: ui.cached ?? null, displayed: ui.displayed ?? [], elements: ui.elements ?? 0, accentColor: me.accent_color ?? null };
            // Ce que ton client garde en cache pour ta fiche : c'est de là que vient la couleur affichée
            // (thème déduit par YABDP4Nitro de la bio en cache, sinon couleur de bannière).
            snap.profileCache = this.clientProfileView();
            snap.client = { fetchProfile: !!Api.findFetchProfile(), dispatcher: !!Api.discordDispatcher() };
        } catch (e) { snap.avatar = { error: Api.describe(e) }; }
        try {
            const st = await Api.getCustomStatus();
            const raw = st.text ?? "";
            snap.status = { length: raw.length, has3y3: Core.buildStatusText(raw, null) !== raw };
        } catch (e) { snap.status = { error: Api.describe(e) }; }
        snap.state = { activeIndex: this.state.activeIndex, since: this.state.activeSinceMs, enabled: this.settings.enabled, time: this.settings.time, bannerMode: this.settings.bannerMode };
        snap.banners = this.entries.map((e, i) => ({ i, kind: e.banner?.kind ?? null, hash: e.banner?.hash ?? null })).filter(b => b.kind);
        snap.lastResult = this.lastResult;
        this.save("snapshot", snap);
        return snap;
    }

    /**
     * Diagnostic au démarrage : teste chaque moyen de parler à Discord (écriture sans effet sur la
     * bio), conserve les réponses brutes dans le fichier de données, puis relance la rotation si un
     * moyen fonctionne. Le token n'est jamais écrit.
     */
    async runStartupDiagnostic() {
        if (this.diagRunning) return;
        this.diagRunning = true;
        const report = { at: Date.now(), version: PLUGIN_VERSION, info: Api.diagInfo(), tests: [] };
        const bio = (await Api.getMyProfile().catch(() => ({ bio: "" }))).bio ?? "";
        report.bioLength = bio.length;
        if (bio.length > Core.BIO_LIMIT) {
            this.diagRunning = false;
            Core.checkBio(bio);
        }
        { // sauvegarde immédiate du texte de ta bio s'il y en a un (jamais perdu)
            const t = bioText(bio), bk = this.data("bioBackup", null);
            if (t && (!bk?.text || t.length >= bk.text.length)) this.save("bioBackup", { text: t, at: Date.now() });
        }
        report.bioInfo = await Api.getMyProfile().then(p => ({ textLength: p.apiTextLength, clientTextLength: p.clientTextLength, usedClient: p.usedClient, textPreview: bioText(p.bio).slice(0, 80) })).catch(e => ({ error: Api.describe(e) }));
        report.backup = this.data("bioBackup", null)?.text?.length ?? null;
        const add = async (name, fn) => {
            let r;
            try { r = await fn(); } catch (e) { r = { error: Api.describe(e) }; }
            report.tests.push({ name, ...r });
            this.save("diag", report);
            this.bd.Logger.log(PLUGIN_NAME, `[diag] ${name}: ${r.ok ? "OK" : "échec"} ${r.status ?? ""} ${r.error ?? ""}`);
        };
        const sp = { "X-Super-Properties": Api.getSuperProps() };
        await add("BdApi.Net.fetch, sans X-Super-Properties", () => Api.diag.fetch("PATCH", "/users/@me/profile", { bio }, {}));
        await add("BdApi.Net.fetch, avec X-Super-Properties", () => Api.diag.fetch("PATCH", "/users/@me/profile", { bio }, sp));
        await add("XMLHttpRequest, avec X-Super-Properties", () => Api.diag.xhr("PATCH", "/users/@me/profile", { bio }, sp));
        await add("fetch de Discord, avec X-Super-Properties", () => Api.diag.wfetch("PATCH", "/users/@me/profile", { bio }, sp));
        await add("module HTTP interne de Discord", () => Api.diag.module("PATCH", "/users/@me/profile", { bio }));
        report.infoAfter = Api.diagInfo();
        report.working = report.tests.filter(t => t.ok).map(t => t.name);
        report.ui = Api.uiAvatarHashes();
        try {
            const entry = this.entries[this.state.activeIndex];
            if (entry?.avatar?.key) {
                const bitmap = await createImageBitmap(await Browser.Assets.get(entry.avatar.key));
                const c = document.createElement("canvas");
                c.width = c.height = 48;
                c.getContext("2d").drawImage(bitmap, 0, 0, 48, 48);
                bitmap.close();
                report.activeThumb = c.toDataURL("image/png");
                report.activeName = entry.name;
            }
        } catch (e) { report.activeThumbError = Api.describe(e); }
        this.save("diag", report);
        this.diagRunning = false;
        if (report.working.length) { // un moyen fonctionne : on annule l'attente et on applique ce qui est dû
            for (const st of [this.state, this.state.banner]) { st.nextAttemptAt = null; st.attempts = {}; }
            this.saveState();
            this.check();
        }
    }
    stop() {
        this.stopped = true;
        this.unwatchAvatar?.();
        clearTimeout(this.timers.avatar);
        clearTimeout(this.timers.snapshot);
        clearTimeout(this.timers.resync);
        clearInterval(this.timers.interval);
        clearTimeout(this.timers.timeout);
        this.bd.DOM.removeStyle(PLUGIN_NAME);
    }

    schedule() {
        clearInterval(this.timers.interval);
        clearTimeout(this.timers.timeout);
        const minutes = Core.parseHHMM(this.settings.time);
        const tick = () => {
            clearTimeout(this.timers.timeout);
            this.check();
            this.timers.timeout = setTimeout(tick, Math.min(Core.msUntilNextSlot(Date.now(), minutes) + 1000, 2147483647));
        };
        this.timers.interval = setInterval(() => this.check(), 60000);
        tick();
    }

    minutes() { return Core.parseHHMM(this.settings.time); }
    /** Une « piste » = une liste d'images avec son propre planning (les pps, les bannières en rotation). */
    trackOf(kind) {
        return kind === "banner"
            ? { items: this.banners, st: this.state.banner, order: this.settings.bannerOrder, enabled: this.settings.bannerMode === "rotation", rotate: manual => this.rotateBanner({ manual }) }
            : { items: this.entries, st: this.state, order: this.settings.order, enabled: true, rotate: manual => this.rotate({ manual }) };
    }
    /** État d'une piste, exprimé en créneaux selon l'heure de rotation actuelle. */
    slotsOf(kind) {
        return Core.trackSlots(this.trackOf(kind).st, this.minutes());
    }
    /** Élément qui devrait être actif (ou le prochain si rien n'est actif). */
    plan(kind, manual = false, now = Date.now()) {
        const { items, order, enabled } = this.trackOf(kind);
        if (!enabled || !items.length) return null;
        const nowSlot = Core.slotNumber(now, this.minutes());
        if (manual) return { index: Core.pickNextIndex(this.slotsOf(kind).activeIndex, items.length, order), sinceSlot: nowSlot, changed: true, manual: true };
        const w = Core.walkSchedule(items.map(i => i.duration), this.slotsOf(kind), nowSlot, order);
        return w ? { ...w, first: w.sinceSlot === nowSlot && this.slotsOf(kind).activeIndex === null } : null;
    }
    check() {
        if (!this.settings.enabled) return;
        const now = Date.now();
        for (const kind of ["avatar", "banner"]) {
            const { items, st, enabled, rotate } = this.trackOf(kind);
            if (!enabled || !items.length) continue;
            const slot = Core.slotNumber(now, this.minutes());
            if ((st.attempts?.[slot] ?? 0) >= MAX_ATTEMPTS) continue;   // trop d'échecs sur ce créneau
            if ((st.nextAttemptAt ?? 0) > now) continue;                 // en attente après un échec
            if (Core.walkSchedule(items.map(i => i.duration), this.slotsOf(kind), slot, this.trackOf(kind).order)?.changed) rotate(false);
        }
    }
    /** Mémorise la prise de service d'un élément : l'instant réel si c'est maintenant, le début de sa période sinon. */
    activate(kind, plan) {
        const st = this.trackOf(kind).st;
        st.activeIndex = plan.index;
        st.activeSinceMs = plan.manual || plan.first ? Date.now() : Math.min(Core.slotStart(plan.sinceSlot, this.minutes()).getTime(), Date.now());
        this.saveState();
    }
    countAttempt(kind) {
        const st = this.trackOf(kind).st;
        const slot = Core.slotNumber(Date.now(), this.minutes());
        st.attempts = { ...st.attempts, [slot]: (st.attempts?.[slot] ?? 0) + 1 };
        this.saveState();
    }
    /** Les deux pistes écrivent dans la bio : on les fait passer l'une après l'autre. */
    runExclusive(fn) {
        const guarded = async () => {
            // Une action qui ne répond jamais ne doit pas bloquer les suivantes indéfiniment.
            const timer = setTimeout(() => { this.trace("file d'attente", "réinitialisée après 90 s sans réponse d'une action"); this.queue = Promise.resolve(); }, 90000);
            try { return await fn(); } finally { clearTimeout(timer); }
        };
        const run = this.queue.then(guarded, guarded);
        this.queue = run.catch(() => {});
        return run;
    }
    /** Journal des actions (conservé dans le fichier de données, pour diagnostiquer). */
    trace(label, event, extra) {
        try {
            const t = this.data("trace", []) || [];
            t.push({ at: Date.now(), label, event, ...(extra !== undefined ? { extra: String(extra).slice(0, 300) } : {}) });
            this.save("trace", t.slice(-40));
        } catch (e) { /* la trace ne doit jamais casser le plugin */ }
    }

    // ---- Rotation des pps
    rotate({ manual = false } = {}) { return this.runExclusive(() => this.doRotateAvatar(manual)); }

    async doRotateAvatar(manual) {
        // Recalculé au moment où c'est son tour (pas quand le check() a été déclenché) : si un autre
        // changement vient d'avoir lieu, il ne reste plus rien à faire → pas de double changement.
        const plan = this.plan("avatar", manual);
        if (!plan || (!manual && !plan.changed)) return false;
        return this.applyAvatarPlan(plan, !manual);
    }
    /** Bouton ▶ : applique la pp de ton choix (pp + sa bannière + couleurs) et la désigne comme active. */
    applyEntry(entry) {
        const index = this.entries.indexOf(entry);
        if (index < 0) return Promise.resolve(false);
        return this.runExclusive(() => this.applyAvatarPlan({ index, sinceSlot: Core.slotNumber(Date.now(), this.minutes()), changed: true, manual: true }, false));
    }

    async applyAvatarPlan(plan, auto) {
        if (auto) this.countAttempt("avatar");
        const s = this.settings;
        const entry = this.entries[plan.index];
        const done = [], skipped = [], failed = [], notes = [];
        let detail = null;
        // Une étape secondaire qui échoue (statut, Imgur) ne doit pas empêcher les autres
        // ni provoquer un nouveau changement de pp au retry.
        const attempt = async (label, fn) => {
            try { await fn(); return true; }
            catch (e) { failed.push(`${label} (${Api.describe(e)})`); this.logErr(`${label}:`, e); return false; }
        };
        try {
            // Le contrôle de longueur doit précéder toute modification sur Discord.
            let avatarUpdate;
            const applyPhoto = async () => {
                // 1) La pp — avec vérification auprès de Discord et rafraîchissement de ton client
                const avatarBlob = entry.avatar?.key ? await Browser.Assets.get(entry.avatar.key) : null;
                if (s.avatarReal) {
                    if (!avatarBlob) throw new Error(`Image de la pp introuvable (${entry.name}).`);
                    const before = await Api.getUser().then(u => u.avatar ?? null).catch(() => null);
                    let user = await Api.patch("/users/@me", { avatar: await Browser.blobToDataURL(avatarBlob) });
                    if (!user || typeof user !== "object" || typeof user.avatar !== "string") user = await Api.getUser();
                    const hash = user.avatar;
                    if (typeof hash !== "string" || !hash) throw new Error("Discord n'a pas confirmé le changement d'avatar.");
                    this.state.lastAvatarHash = hash;
                    avatarUpdate = { before, hash, refresh: Api.refreshLocalUser(user) };
                    done.unshift("pp");
                }
                if (s.avatar3y3) {
                    await attempt("pp 3y3", async () => {
                        const hash = entry.avatarHash || (isFileAsset(entry.avatar) ? await this.ensureImgur(entry.avatar, "avatar") : null);
                        if (hash && entry.avatarHash !== hash) { entry.avatarHash = hash; this.saveEntries(); }
                        if (!hash) { skipped.push("pp 3y3 (colle un lien Imgur sur cette pp)"); return; }
                        const status = await Api.getCustomStatus();
                        await Api.setCustomStatus(Core.buildStatusText(status.text, hash), status.emoji);
                        done.splice(s.avatarReal ? 1 : 0, 0, "pp 3y3");
                    });
                }
            };

            // 2) Bannière (associée / globale / aucune) et couleurs → bio
            const mode = s.bannerMode;
            const bannerAsset = mode === "global" ? this.globalBanner : mode === "paired" ? (entry.banner || this.globalBanner) : null;
            let colors = null;
            const wantAccent = s.accentColorReal !== false;
            const wantTheme = s.colorsEnabled && !entry.style?.omitTheme;
            if (wantTheme || wantAccent) {
                await attempt("couleurs", async () => {
                    const c = await this.colorsForActive(entry, bannerAsset);
                    if (c) { colors = c; done.push(wantTheme ? "couleurs" : "couleur bannière"); }
                    else skipped.push("couleurs (aucune image disponible)");
                });
            }
            let bannerHash = mode === "rotation" ? "keep" : null; // "rotation" : la piste bannière gère elle-même
            let bannerFailed = false;
            if (mode === "paired" || mode === "global") {
                const before = failed.length;
                await attempt("bannière", async () => {
                    bannerHash = bannerAsset ? await this.hashForAsset(bannerAsset) : null;
                    if (bannerAsset && !bannerHash) skipped.push("bannière (fichier sans lien Imgur)");
                    if (bannerHash) done.push("bannière");
                });
                bannerFailed = failed.length > before;
            }
            const accentColor = wantAccent && colors?.primary ? Core.hexToInt(colors.primary) : null;
            const style = entry.style ?? (this.state.styleApplied ? {} : undefined);
            const bio = await this.applyBio({
                colors: entry.style?.omitTheme ? null : s.colorsEnabled ? colors : "keep",
                bannerHash, accentColor, keepBannerOnFailure: bannerFailed, style, beforeWrite: applyPhoto
            });
            if (avatarUpdate) {
                const { before, hash, refresh } = avatarUpdate;
                await new Promise(resolve => setTimeout(resolve, 500));
                await this.syncAvatarCache("après rotation");
                const ui = Api.uiAvatarHashes();
                const short = h => (h ? `${h.slice(0, 6)}…` : "?");
                const uiText = ui.error ? ui.error : ui.displayed.length ? (ui.displayed.every(h => h === hash) ? "à jour ✔" : `affiche encore ${ui.displayed.map(short).join(", ")}`) : "aucune pp affichée à l'écran";
                detail = `avatar Discord : ${short(before)} → ${short(hash)} · interface : ${uiText} · cache du client : ${ui.cached === hash ? "à jour ✔" : short(ui.cached)}${refresh.dispatched ? " · client prévenu (CURRENT_USER_UPDATE)" : refresh.mutated ? " · client corrigé" : ""}`;
                if (before === hash) notes.push("cette pp était déjà en place");
                if (ui.cached !== hash || ui.displayed?.some(h => h !== hash)) notes.push("l’interface affiche encore une ancienne pp");
            }
            if (style?.decoration) done.push("décoration");
            if (style?.effect) done.push("effet");
            if (bio.keptPrevious) done.push("bannière (inchangée)");
            if (bio.removedBanner) done.push("bannière retirée");
            if (bio.restored) notes.push(`ton texte de bio a été restauré (${bio.textLength} car.)`);
            // bannière annoncée mais impossible à afficher (fichier sans lien Imgur) → bien le signaler
            const bannerMissing = (mode === "paired" || mode === "global") && bannerAsset && !bannerHash && !bio.keptPrevious;
            if (bannerMissing) notes.push("ta bannière ne s'affiche pas : c'est un fichier. Uploade-le sur imgur.com (New post), copie le lien de l'image, puis clique 🔗 Bannière sur cette pp");

            this.state.lastRunAt = Date.now();
            this.activate("avatar", plan);
            return this.finish("avatar", `#${plan.index + 1} « ${entry.name} » appliquée`, done, skipped, failed, true, { detail, notes, warn: bannerMissing });
        } catch (err) {
            return this.fail("avatar", err);
        }
    }

    // ---- Rotation indépendante des bannières
    rotateBanner({ manual = false } = {}) { return this.runExclusive(() => this.doRotateBanner(manual)); }

    async doRotateBanner(manual) {
        const plan = this.plan("banner", manual); // recalculé au moment où c'est son tour (pas de double changement)
        if (!plan || (!manual && !plan.changed)) return false;
        const item = this.banners[plan.index];
        let hash = null;
        try { hash = await this.hashForAsset(item.asset); }
        catch (err) { return this.fail("banner", err); }
        if (!hash) {
            // rien à afficher pour celle-ci : on saute sans toucher à la bio
            this.activate("banner", plan);
            return this.finish("banner", `« ${item.name} » ignorée`, [], ["pas de lien Imgur (fichier sans Client-ID)"], [], true);
        }
        if (!manual) this.countAttempt("banner");
        const done = [], skipped = [], failed = [];
        const s = this.settings;
        let colors = "keep", accentColor = null;
        const wantAccent = s.accentColorReal !== false;
        if ((s.colorsEnabled || wantAccent) && s.colorSource === "banner") {
            try {
                const c = await this.colorsForAsset(item.asset);
                if (c) {
                    if (s.colorsEnabled) colors = c;
                    if (wantAccent && c.primary) accentColor = Core.hexToInt(c.primary);
                    done.push(s.colorsEnabled ? "couleurs" : "couleur bannière");
                }
            }
            catch (e) { failed.push(`couleurs (${Api.describe(e)})`); }
        }
        try {
            await this.applyBio({ colors: this.entries[this.state.activeIndex]?.style?.omitTheme ? null : colors, bannerHash: hash, accentColor });
            this.activate("banner", plan);
            return this.finish("banner", `bannière #${plan.index + 1} « ${item.name} » appliquée`, ["bannière", ...done], skipped, failed);
        } catch (err) {
            return this.fail("banner", err);
        }
    }

    /**
     * Ecrit la bio : ton texte est conservé à l'identique (jamais raccourci), les payloads 3y3 sont
     * mis à jour. Protections : base = le plus long entre l'API et ton client, sauvegarde du texte,
     * refus d'écrire plus court, relecture après écriture.
     */
    async applyBio({ colors, bannerHash, style, beforeWrite, accentColor = null, keepBannerOnFailure = false, forceText = null }) {
        let t0 = Date.now();
        const profile = await Api.getMyProfile();
        this.trace("bio", "lue", `${Date.now() - t0} ms · Discord ${profile.apiTextLength ?? "?"} car., client ${profile.clientTextLength ?? "?"} car.${profile.apiError ? " · " + profile.apiError : ""}`);
        if (profile.apiBio == null && profile.clientTextLength == null) throw new Error("Bio inaccessible. Aucun changement appliqué.");
        const bio = profile.bio ?? "";
        const text = bioText(bio);
        // sauvegarde du texte (pour ne jamais le perdre)
        const backup = this.data("bioBackup", null);
        if (text && (!backup?.text || text.length >= backup.text.length)) this.save("bioBackup", { text, at: Date.now() });
        let restore = ""; // texte à remettre : sauvegarde perdue côté Discord, ou texte imposé (restauration)
        const backupText = bioText(backup?.text);
        if (forceText) forceText = bioText(forceText);
        if (forceText && forceText.length > text.length) restore = forceText.length >= backupText.length ? forceText : backupText;
        else if (!text && backupText) restore = backupText;
        // Si le texte a disparu, conserver aussi les codes encore présents.
        const base = restore && !text && bio ? restore + " " + bio : restore || bio;
        const reference = restore || text;
        const previous = Core.existingBannerHash(bio);
        let keptPrevious = false, removedBanner = false;
        if (keepBannerOnFailure && previous) {
            // upload en panne : on garde la bannière déjà annoncée dans la bio plutôt que de l'enlever
            bannerHash = previous;
            keptPrevious = true;
        }
        if (bannerHash === null && previous) removedBanner = true;
        const newBio = Core.checkBio(Core.buildBio(base, { colors, bannerHash, style }));
        const newText = bioText(newBio);
        if (reference && newText.length < reference.length) {
            throw new Error(`Protection de ta bio : j'ai refusé d'écrire un texte plus court (${newText.length} car. au lieu de ${reference.length}). Ta bio n'a pas été modifiée.`);
        }
        if (beforeWrite) await beforeWrite();
        t0 = Date.now();
        const patchBody = { bio: newBio };
        const validAccent = typeof accentColor === "number" && Number.isInteger(accentColor) && accentColor >= 0 && accentColor <= 0xFFFFFF;
        if (validAccent) patchBody.accent_color = accentColor;
        await Api.patch("/users/@me/profile", patchBody);
        if (style) {
            this.state.styleApplied = !!(style.decoration || style.effect);
            this.saveState();
        }
        this.trace("bio", "écrite", `${Date.now() - t0} ms · ${newBio.length} car.${validAccent ? " · accent #" + accentColor.toString(16).padStart(6, "0") : ""} · ${Api.lastError() || "ok"}`);
        if (validAccent) {
            // Discord attend accent_color sur PATCH /users/@me (en plus de /users/@me/profile selon les clients)
            try {
                const updated = await Api.patch("/users/@me", { accent_color: accentColor });
                this.trace("accent", "écrit (/users/@me)", `#${accentColor.toString(16).padStart(6, "0")} · retour ${updated?.accent_color ?? "?"}`);
            } catch (e) {
                this.trace("accent", "échec (/users/@me)", Api.describe(e));
                this.logErr("accent_color (/users/@me):", e);
            }
        }
        // Relecture : Discord a-t-il bien conservé ton texte ? (null = relecture impossible)
        let after = null, afterProfile = null;
        t0 = Date.now();
        try { const p = await Api.getMyProfile(); after = bioText(p.bio); afterProfile = p; } catch (e) { after = null; }
        this.trace("bio", "relue", `${Date.now() - t0} ms · ${after === null ? "impossible" : after.length + " car."}`);
        if (after !== null && newText && !after.includes(newText)) {
            throw new Error(`Ta bio n'a pas été conservée par Discord (texte attendu : ${newText.length} car., relu : ${after.length} car.). Ouvre le panneau → « Restaurer ma bio » (sauvegarde : ${backup?.text?.length ?? newText.length} car.).`);
        }

        // Cache de ton client : bio + couleur de bannière + couleurs du thème, comme si ta fiche venait
        // d'être rouverte — sinon elle continue d'afficher les couleurs de la pp précédente.
        const pair = Core.colorPair(colors);
        const serverProfile = afterProfile?.userProfile ?? null;
        const keepAll = colors === "keep" || colors === undefined;
        const themeColors = pair ? pair.map(Core.hexToInt)
            : (keepAll ? undefined : (serverProfile ? (serverProfile.theme_colors ?? null) : null));
        const accentNow = serverProfile && typeof serverProfile.accent_color === "number" ? serverProfile.accent_color : (validAccent ? accentColor : undefined);
        const cache = await Api.refreshMyProfileCache({ bio: afterProfile?.apiBio ?? newBio, accentColor: accentNow, themeColors }).catch(e => ({ fetchError: Api.describe(e), view: null }));
        const v = cache.view ?? {};
        this.trace("cache", "profil", `retéléchargé:${cache.refreshed ? "oui" : "non"}${cache.fetcher ? "" : " (fonction introuvable)"}${cache.fetchError ? " · " + cache.fetchError : ""} · corrigé:${cache.updatedCache ? "oui" : "non"} · notifié:${cache.emitted ? "oui" : "non"} · bio ${v.colors ? v.colors : "sans couleurs"} · accent ${v.accentColor ?? "aucun"} · thème ${v.themeColors ?? "aucun"}`);
        return { keptPrevious, removedBanner, textLength: newText.length, restored: !!restore };
    }
    // Même budget dans le sélecteur et lors de la rotation. Pour un fichier en
    // attente d’envoi, réserver la longueur maximale du hash Imgur.
    stylePreview(entry, style, bio) {
        const asset = this.bannerFor(entry);
        const bannerHash = this.settings.bannerMode === "rotation" ? "keep"
            : asset?.hash || (asset && this.imgurClientId() ? "0000000000" : null);
        const colors = style.omitTheme ? null : this.settings.colorsEnabled ? ["#000000", "#000000"] : "keep";
        const restore = !bioText(bio) && bioText(this.data("bioBackup", null)?.text);
        const base = restore ? (restore + " " + bio).trimEnd() : bio;
        const next = Core.buildBio(base, { colors, bannerHash, style });
        if (this.entries[this.state.activeIndex] !== entry) return next;
        const now = Core.buildBio(base, { colors, bannerHash: "keep", style });
        return now.length > next.length ? now : next;
    }

    saveStyle(entry, style) {
        return this.runExclusive(async () => {
            const index = this.entries.indexOf(entry);
            if (index < 0) throw new Error("Cette pp a été supprimée.");
            const active = this.state.activeIndex === index;
            if (active) {
                let colors = "keep";
                if (style.omitTheme) colors = null;
                else if (this.settings.colorsEnabled) colors = await this.colorsForActive(entry, this.bannerFor(entry)) || "keep";
                await this.applyBio({ colors, bannerHash: "keep", style });
            } else {
                const profile = await Api.getMyProfile();
                Core.checkBio(this.stylePreview(entry, style, profile.bio));
            }
            entry.style = style;
            this.saveEntries();
            return active;
        });
    }

    /** Retire les caractères 3y3 invisibles (pp 3y3) du statut personnalisé s'il y en a. */
    async clearStatus3y3() {
        return this.runExclusive(async () => {
            const status = await Api.getCustomStatus();
            const raw = status.text ?? "";
            const cleaned = Core.buildStatusText(raw, null);
            if (cleaned === raw) return { had3y3: false, text: cleaned };
            await Api.setCustomStatus(cleaned, status.emoji);
            this.trace("statut", "3y3 retiré", `${raw.length} → ${cleaned.length} car.`);
            return { had3y3: true, text: cleaned };
        });
    }
    /** Réécrit ta bio avec le texte sauvegardé (ou un texte donné), en conservant couleurs et bannière 3y3. */
    restoreBio(text = null) {
        return this.runExclusive(() => this.applyBio({ colors: "keep", bannerHash: "keep", forceText: text ?? this.data("bioBackup", null)?.text ?? "" }));
    }
    forgetBioBackup() { this.save("bioBackup", null); this.notify(); }

    finish(kind, title, done, skipped, failed, ok = true, extra = {}) {
        const notes = extra.notes ?? [];
        const text = `${title} (${done.join(", ") || "rien à faire"})`
            + (skipped.length ? " — ignoré : " + skipped.join(", ") : "")
            + (failed.length ? " — erreurs : " + failed.join(", ") : "")
            + (notes.length ? " — note : " + notes.join(", ") : "");
        this.lastResult[kind] = { ok, at: Date.now(), text, detail: extra.detail ?? null };
        this.save("lastResult", this.lastResult);
        if (ok) { // le plafond de tentatives ne compte que les échecs consécutifs
            const st = this.trackOf(kind).st;
            if ((st.attempts && Object.keys(st.attempts).length) || st.nextAttemptAt) { st.attempts = {}; st.nextAttemptAt = null; this.saveState(); }
        }
        this.bd.Logger.log(PLUGIN_NAME, text);
        this.bd.UI.showToast(`ProfileRotator : ${text}`, { type: failed.length || !ok || extra.warn ? "warning" : "success" });
        this.notify();
        return ok;
    }
    fail(kind, err) {
        const st = this.trackOf(kind).st;
        const n = st.attempts?.[Core.slotNumber(Date.now(), this.minutes())] ?? 0; // 0 = tentative manuelle
        const wait = backoffMinutes(n || 1);
        st.nextAttemptAt = Date.now() + wait * 60000;
        this.saveState();
        const text = Api.describe(err) + (n ? ` — nouvel essai automatique dans ${wait} min` : "");
        this.lastResult[kind] = { ok: false, at: Date.now(), text: Api.describe(err) };
        this.save("lastResult", this.lastResult);
        this.logErr(err);
        this.bd.UI.showToast(`ProfileRotator : erreur — ${text}`, { type: "error", forceShow: true });
        this.notify();
        return false;
    }

    /** Couleurs du thème pour la pp active : depuis la bannière si choisi, sinon celles de la pp (manuelles ou auto). */
    async colorsForActive(entry, bannerAsset) {
        if (this.settings.colorSource === "banner" && bannerAsset) {
            try { return await this.colorsForAsset(bannerAsset); } catch (e) { this.bd.Logger.warn(PLUGIN_NAME, "couleurs de la bannière indisponibles :", e); }
        }
        return entry.avatar?.colors ? { primary: entry.avatar.colors.primary, accent: entry.avatar.colors.accent } : null;
    }
    /** Couleurs d'une image (fichier IndexedDB ou lien Imgur), mises en cache sur l'asset. */
    async colorsForAsset(asset, mask = "none") {
        if (!asset) return null;
        if (asset.colors) return asset.colors;
        const opts = { mask, style: this.settings.colorStyle };
        let colors;
        if (isFileAsset(asset)) {
            const blob = await Browser.Assets.get(asset.key);
            if (!blob) throw new Error("image introuvable");
            const bitmap = await createImageBitmap(blob);
            try { colors = Browser.colorsFromBitmap(bitmap, opts); } finally { bitmap.close(); }
        } else if (asset.kind === "imgur") {
            colors = await Browser.colorsFromUrl(Core.imgurUrl(asset.hash), opts);
        } else {
            return null;
        }
        asset.colors = { primary: colors.primary, accent: colors.accent };
        this.saveEntries();
        return asset.colors;
    }
    /** Hash Imgur d'une image : déjà connu, lien, ou upload du fichier (Client-ID requis). */
    async hashForAsset(asset) {
        if (!asset) return null;
        if (asset.hash) return asset.hash;
        if (asset.kind === "imgur") return asset.hash;
        if (!isFileAsset(asset)) return null;
        return this.ensureImgur(asset, "bannière");
    }
    /** Identifiant Imgur à utiliser : le tien s'il est renseigné, sinon (envoi direct activé) celui du site imgur.com. */
    imgurClientId() {
        const own = this.settings.imgurClientId?.trim();
        if (own) return own;
        return this.settings.directUpload === false ? "" : Api.IMGUR_WEB_CLIENT_ID;
    }
    /** Envoie l'image sur Imgur si nécessaire, renvoie le hash (ou null si aucun moyen d'envoi). */
    async ensureImgur(asset, kind) {
        if (!isFileAsset(asset)) return null;
        if (asset.hash) return asset.hash;
        const clientId = this.imgurClientId();
        if (!clientId) return null;
        const blob = await Browser.Assets.get(asset.key);
        if (!blob) return null;
        let up;
        try { up = await Api.imgurUpload(clientId, blob); }
        catch (err) { throw new Error(`envoi vers Imgur impossible (${Api.describe(err)})`); }
        asset.hash = up.hash;
        if (up.deletehash) { asset.deletehash = up.deletehash; asset.deleteClientId = clientId; }
        this.saveEntries();
        this.trace("imgur", "image envoyée", `${kind} ${up.hash}${clientId === Api.IMGUR_WEB_CLIENT_ID ? " (anonyme)" : ""}`);
        return up.hash;
    }
    /** Envoie sur Imgur tous les fichiers qui n'ont pas encore de hash. */
    async uploadFilesToImgur() {
        if (!this.imgurClientId()) return { ok: 0, failed: 0 };
        const targets = [];
        for (const e of this.entries) {
            if (this.settings.avatar3y3 && isFileAsset(e.avatar) && !e.avatar.hash) targets.push([e.avatar, "avatar", h => { e.avatarHash = h; }]);
            if (isFileAsset(e.banner) && !e.banner.hash) targets.push([e.banner, "bannière", () => {}]);
        }
        for (const b of this.banners) if (isFileAsset(b.asset) && !b.asset.hash) targets.push([b.asset, "bannière", () => {}]);
        if (isFileAsset(this.globalBanner) && !this.globalBanner.hash) targets.push([this.globalBanner, "bannière", () => {}]);
        let ok = 0, failed = 0;
        for (const [asset, kind, after] of targets) {
            try { after(await this.ensureImgur(asset, kind)); ok++; }
            catch (err) { failed++; this.logErr(`Imgur ${kind}: ${Api.describe(err)}`); }
        }
        this.saveEntries();
        return { ok, failed };
    }

    // ---- Gestion des images (appelées par le panneau de réglages)
    async assetFromFile(file, { maxSize = 2048 } = {}) {
        const img = await Browser.importImage(file, { maxSize, mask: "none", style: this.settings.colorStyle, preserveGif: true });
        const key = "banner_" + Browser.uid();
        await Browser.Assets.put(key, img.blob);
        return { kind: "file", key, width: img.width, height: img.height, hash: null, animated: !!img.animated, colors: { primary: img.colors.primary, accent: img.colors.accent } };
    }
    assetFromLink(url) {
        const hash = Core.imgurHashFromUrl(url);
        return hash ? { kind: "imgur", hash, link: url.trim(), colors: null } : null;
    }
    /**
     * Résout n'importe quel lien Imgur en hash d'image : lien direct, page d'image, publication
     * (« New post » → imgur.com/a/…), album, galerie. Pour une publication, on lit la page publique
     * pour y trouver l'adresse de l'image.
     */
    async resolveImgurHash(text) {
        const t = String(text ?? "").trim();
        const direct = Core.imgurHashFromUrl(t);
        if (direct) return direct;
        const page = Core.imgurPageUrl(t);
        if (!page) return null;
        const bd = this.bd;
        const res = await Api.withTimeout(() => bd.Net.fetch(page, { headers: { Accept: "text/html" } }), 15000, "Imgur");
        if (!res.ok) throw new Error(`Imgur a répondu ${res.status} pour ${page}`);
        const html = await Api.withTimeout(() => res.text(), 10000, "Imgur");
        const hash = Core.imgurHashFromHtml(html);
        if (!hash) throw new Error(`Aucune image trouvée dans cette publication Imgur (${page}). Ouvre-la et copie l'adresse directe de l'image (clic droit → « Copier l'adresse de l'image »).`);
        this.trace("imgur", "publication résolue", `${page} → ${hash}`);
        return hash;
    }
    async deleteAsset(asset) {
        if (isFileAsset(asset)) await Browser.Assets.delete(asset.key).catch(() => {});
        // image envoyée sur Imgur par le plugin et retirée : on la supprime là-bas aussi (si on peut)
        if (asset?.deletehash && asset.deleteClientId) Api.imgurDelete(asset.deleteClientId, asset.deletehash).catch(() => {});
    }

    async addAvatarFiles(files) {
        const added = [];
        for (const file of files) {
            try {
                const img = await Browser.importImage(file, { maxSize: this.settings.avatarSize, mask: "circle", style: this.settings.colorStyle });
                const key = "avatar_" + Browser.uid();
                await Browser.Assets.put(key, img.blob);
                this.entries.push({
                    id: Browser.uid(),
                    name: file.name.replace(/\.[^.]+$/, ""),
                    duration: 1,
                    avatar: { kind: "file", key, width: img.width, height: img.height, colors: { primary: img.colors.primary, accent: img.colors.accent, auto: true } },
                    avatarHash: null,
                    banner: null
                });
                added.push(file.name);
            } catch (err) {
                this.bd.UI.showToast(`ProfileRotator : impossible de lire ${file.name}`, { type: "error" });
                this.logErr(err);
            }
        }
        this.saveEntries();
        return added;
    }
    /** Bannières en rotation : depuis des fichiers. */
    async addBannerFiles(files) {
        for (const file of files) {
            try {
                const asset = await this.assetFromFile(file);
                this.banners.push({ id: Browser.uid(), name: file.name.replace(/\.[^.]+$/, ""), duration: 1, asset });
            } catch (err) {
                this.bd.UI.showToast(`ProfileRotator : impossible de lire ${file.name}`, { type: "error" });
                this.logErr(err);
            }
        }
        this.saveEntries();
        return this.banners.length;
    }
    /** Bannières en rotation : depuis des liens Imgur (un par ligne ; publications/albums acceptés). */
    async addBannerLinks(text) {
        const tokens = String(text ?? "").split(/\s+/).filter(Boolean);
        let added = 0, invalid = 0;
        for (const token of tokens) {
            let hash = null;
            try { hash = await this.resolveImgurHash(token); } catch (e) { this.bd.Logger.warn(PLUGIN_NAME, `Imgur : ${Api.describe(e)}`); }
            if (!hash) { invalid++; continue; }
            if (this.banners.some(b => b.asset?.hash === hash)) continue;
            this.banners.push({ id: Browser.uid(), name: hash, duration: 1, asset: { kind: "imgur", hash, link: Core.imgurUrl(hash), colors: null } });
            added++;
        }
        this.saveEntries();
        return { added, invalid };
    }
    /** Bannière associée à une pp : fichier ou lien Imgur. */
    async setBannerFor(entry, source) {
        const asset = typeof source === "string" ? this.assetFromLink(source) : await this.assetFromFile(source);
        if (!asset) return false;
        if (typeof source !== "string") asset.name = source.name;
        await this.deleteAsset(entry.banner);
        entry.banner = asset;
        this.saveEntries();
        return true;
    }
    /**
     * Écrit tout de suite dans la bio la bannière 3y3 d'une pp (ou la globale) — sans attendre la
     * prochaine rotation. Les couleurs déjà présentes sont conservées. Renvoie le hash écrit.
     */
    async publishBanner(entry = null) {
        const mode = this.settings.bannerMode;
        if (mode === "rotation") throw new Error("Bannières en rotation : utilise « Appliquer la bannière suivante maintenant ».");
        if (mode === "none") throw new Error("Le mode « Pas de bannière » est actif : choisis un autre mode de bannière plus haut.");
        const asset = entry ? (entry.banner || this.globalBanner) : this.globalBanner;
        const hash = asset ? await this.hashForAsset(asset) : null;
        this.trace("bannière", "prête", `${hash ?? "aucune"} · mode ${mode}`);
        if (asset && !hash) throw new Error(this.imgurClientId() ? "L'image n'a pas pu être envoyée sur Imgur." : "Image enregistrée, mais impossible de la mettre sur Imgur (envoi direct désactivé et pas de Client-ID) : colle plutôt un lien https://imgur.com/…");
        await this.runExclusive(() => this.applyBio({ colors: "keep", bannerHash: hash }));
        this.trace("bannière", "publiée", hash ?? "retirée de la bio");
        return hash;
    }
    /** Écrit tout de suite la pp 3y3 (P{hash}) dans ton statut personnalisé. */
    async publishAvatar3y3(entry) {
        if (!this.settings.avatar3y3) throw new Error("Active d'abord « Aussi la pp en 3y3 dans le statut ».");
        if (!entry.avatarHash) throw new Error("Aucun lien Imgur pour la pp 3y3.");
        const hash = entry.avatarHash;
        await this.runExclusive(async () => {
            let t0 = Date.now();
            const status = await Api.getCustomStatus();
            this.trace("pp 3y3", "statut lu", `${Date.now() - t0} ms`);
            t0 = Date.now();
            await Api.setCustomStatus(Core.buildStatusText(status.text, hash), status.emoji);
            this.trace("pp 3y3", "statut écrit", `${Date.now() - t0} ms`);
        });
        return hash;
    }
    async clearBanner(entry) {
        await this.deleteAsset(entry.banner);
        entry.banner = null;
        this.saveEntries();
    }
    async setGlobalBanner(source) {
        const asset = typeof source === "string" ? this.assetFromLink(source) : await this.assetFromFile(source);
        if (!asset) return false;
        if (typeof source !== "string") asset.name = source.name;
        await this.deleteAsset(this.globalBanner);
        this.globalBanner = asset;
        this.saveEntries();
        return true;
    }
    async clearGlobalBanner() {
        await this.deleteAsset(this.globalBanner);
        this.globalBanner = null;
        this.saveEntries();
    }
    setAvatarHash(entry, hash) {
        entry.avatarHash = hash || null;
        this.saveEntries();
    }
    async setDuration(item, days) {
        item.duration = this.clampDuration(days);
        this.saveEntries();
        this.saveState();
    }
    async removeEntry(entry) {
        const i = this.entries.indexOf(entry);
        if (i < 0) return;
        await this.deleteAsset(entry.avatar);
        await this.deleteAsset(entry.banner);
        this.entries.splice(i, 1);
        if (this.state.activeIndex === i) { this.state.activeIndex = null; this.state.activeSinceMs = null; }
        else if (this.state.activeIndex > i) this.state.activeIndex--;
        this.saveEntries();
        this.saveState();
    }
    async removeBanner(item) {
        const i = this.banners.indexOf(item);
        if (i < 0) return;
        await this.deleteAsset(item.asset);
        this.banners.splice(i, 1);
        const st = this.state.banner;
        if (st.activeIndex === i) { st.activeIndex = null; st.activeSinceMs = null; }
        else if (st.activeIndex > i) st.activeIndex--;
        this.saveEntries();
        this.saveState();
    }
    moveItem(list, st, item, dir) {
        const i = list.indexOf(item);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= list.length) return;
        if (st.activeIndex === i) st.activeIndex = j;
        else if (st.activeIndex === j) st.activeIndex = i;
        [list[i], list[j]] = [list[j], list[i]];
        this.saveEntries();
        this.saveState();
    }
    moveEntry(entry, dir) { this.moveItem(this.entries, this.state, entry, dir); }
    moveBanner(item, dir) { this.moveItem(this.banners, this.state.banner, item, dir); }

    // ---- Couleurs
    setEntryColors(entry, patch) {
        const c = entry.avatar.colors;
        entry.avatar.colors = { ...c, ...patch };
        this.saveEntries();
    }
    async resetEntryColors(entry) {
        const blob = await Browser.Assets.get(entry.avatar.key);
        const bitmap = await createImageBitmap(blob);
        try { const c = Browser.colorsFromBitmap(bitmap, { mask: "circle", style: this.settings.colorStyle }); entry.avatar.colors = { primary: c.primary, accent: c.accent, auto: true }; }
        finally { bitmap.close(); }
        this.saveEntries();
    }
    /** Recalcule les couleurs automatiques (pps « auto » et bannières) avec le style courant. */
    async recomputeAutoColors() {
        const jobs = [];
        for (const e of this.entries) {
            if (e.avatar?.colors?.auto !== false || !e.avatar?.colors) jobs.push(() => this.resetEntryColors(e));
        }
        for (const b of [...this.banners.map(b => b.asset), this.globalBanner, ...this.entries.map(e => e.banner)]) {
            if (b?.colors) jobs.push(async () => { b.colors = null; await this.colorsForAsset(b); });
        }
        let failed = 0;
        for (const job of jobs) { try { await job(); } catch (e) { failed++; } }
        this.saveEntries();
        return { done: jobs.length - failed, failed };
    }

    setSetting(key, value) {
        this.settings[key] = value;
        this.saveSettings();
        if (["time", "order", "enabled", "bannerOrder", "bannerMode"].includes(key)) {
            // Une action explicite de ta part annule l'attente après un échec : le plugin réessaie tout de suite.
            for (const st of [this.state, this.state.banner]) { st.nextAttemptAt = null; st.attempts = {}; }
            this.saveState();
            this.schedule();
        }
        this.notify();
    }

    /** Pp à montrer dans l'aperçu : celle qui est (ou sera) active. */
    previewEntry() {
        if (!this.entries.length) return null;
        const plan = this.plan("avatar", false);
        const st = this.state;
        const index = st.activeIndex !== null && st.activeIndex < this.entries.length ? st.activeIndex : plan?.index ?? 0;
        return { entry: this.entries[index], index, sinceSlot: plan?.sinceSlot ?? this.slotsOf("avatar").activeSinceSlot };
    }
    /** Bannière qui s'applique à une pp selon le mode. */
    bannerFor(entry) {
        const mode = this.settings.bannerMode;
        if (mode === "global") return this.globalBanner;
        if (mode === "paired") return entry.banner || this.globalBanner;
        if (mode === "rotation") {
            const plan = this.plan("banner", false);
            const st = this.state.banner;
            const index = st.activeIndex !== null && st.activeIndex < this.banners.length ? st.activeIndex : plan?.index ?? 0;
            return this.banners[index]?.asset ?? null;
        }
        return null;
    }
    myName() {
        try {
            const me = this.bd.Webpack?.Stores?.UserStore?.getCurrentUser?.();
            return me?.global_name || me?.username || "Toi";
        } catch (e) { return "Toi"; }
    }

    /** Bilan de santé lisible : où en est le plugin, que répond Discord, ce que ton client affiche. */
    async diagnose() {
        const L = [];
        const ok = (cond, yes, no) => L.push(`${cond ? "✔" : "✖"} ${cond ? yes : no}`);
        const s = this.settings, mins = this.minutes();
        L.push(`ProfileRotator ${PLUGIN_VERSION} — ${new Date().toLocaleString("fr-FR")}`);
        L.push(`Images : ${this.entries.length} pp(s), ${this.banners.length} bannière(s) en rotation${this.globalBanner ? ", bannière globale" : ""}`);
        ok(s.enabled, "Rotation automatique activée", "Rotation automatique DÉSACTIVÉE");
        ok(s.avatarReal, "Changement de la vraie pp activé", "Changement de la vraie pp DÉSACTIVÉ");
        L.push(`Réglages : heure ${s.time}, ordre ${s.order}, bannières « ${s.bannerMode} », couleurs ${s.colorsEnabled ? "activées" : "désactivées"}`);
        const st = this.state;
        if (this.entries.length) {
            const p = this.plan("avatar", false);
            if (st.activeIndex !== null && this.entries[st.activeIndex]) L.push(`pp active : #${st.activeIndex + 1} « ${this.entries[st.activeIndex].name} », depuis le ${new Date(st.activeSinceMs).toLocaleString("fr-FR")}`);
            else L.push("Aucune pp appliquée pour l'instant (première application dès que possible)");
            if (p?.changed) L.push(`→ un changement est DÛ maintenant (vers #${p.index + 1})`);
            else if (p && st.activeIndex !== null) L.push(`→ prochain changement le ${Core.formatDateTime(Core.slotStart(p.sinceSlot + this.clampDuration(this.entries[st.activeIndex].duration), mins))}`);
            if (st.nextAttemptAt > Date.now()) L.push(`→ en attente après un échec : nouvel essai à ${Core.formatDateTime(new Date(st.nextAttemptAt))}`);
        }
        for (const kind of ["avatar", "banner"]) {
            const r = this.lastResult[kind];
            if (r) L.push(`Dernier lancement (${kind === "avatar" ? "pp" : "bannière"}) : ${r.text}${r.detail ? ` — ${r.detail}` : ""}`);
        }
        // ---- Discord
        let me = null;
        try { me = await Api.getUser(); L.push(`Appels Discord : ${Api.mode()} — lecture ✔`); }
        catch (e) { L.push(`Appels Discord : ${Api.mode()} — ERREUR de lecture : ${Api.describe(e)}`); }
        try { await this.applyBio({ colors: "keep", bannerHash: "keep" }); L.push("Écriture (ta bio réécrite à l'identique, texte protégé) : acceptée par Discord ✔"); }
        catch (e) { L.push(`Écriture : REFUSÉE ou bloquée ✖ — ${Api.describe(e)}`); }
        const raw = this.data("diag", null);
        if (raw?.tests?.length) {
            L.push(`Tests de communication du ${new Date(raw.at).toLocaleString("fr-FR")} :`);
            for (const t of raw.tests) L.push(`  ${t.ok ? "✔" : t.skipped ? "–" : "✖"} ${t.name}${t.skipped ? ` : ${t.skipped}` : t.error ? ` : ${t.error}` : ` : HTTP ${t.status}${t.body ? ` ${t.body.slice(0, 120)}` : " (réponse vide)"}`}`);
        }
        const trace = (this.data("trace", []) || []).slice(-12);
        if (trace.length) {
            L.push("Dernières actions :");
            for (const t of trace) L.push(`  ${new Date(t.at).toLocaleTimeString("fr-FR")} · ${t.label} · ${t.event}${t.extra ? ` (${t.extra})` : ""}`);
        }
        if (me) {
            const local = Api.localAvatarHash();
            const ui = Api.uiAvatarHashes();
            const short = h => (h ? `${h.slice(0, 6)}…` : "?");
            L.push(`Compte : ${me.username ?? "?"} (id se terminant par …${String(me.id).slice(-6)})`);
            L.push(`Avatar selon Discord (ce que voient les autres) : ${short(me.avatar)}`);
            L.push(`Avatar en cache dans ton client : ${short(local)} — ${local === (me.avatar ?? null) ? "identique ✔" : "DIFFÉRENT ⚠ ton client n'a pas rafraîchi"}`);
            L.push(`Avatar affiché à l'écran : ${ui.error ? ui.error : ui.displayed.length ? `${ui.displayed.map(short).join(", ")} (${ui.elements} image(s)) — ${ui.displayed.every(h => h === me.avatar) ? "à jour ✔" : "ANCIEN ⚠ change de salon ou rouvre ton profil"}` : "aucune image de ta pp à l'écran en ce moment"}`);
        }
        try {
            const prof = await Api.getMyProfile();
            const bio = prof.bio ?? "";
            const bannerHash = Core.existingBannerHash(bio);
            L.push(`Bio : ${bioText(bio).length} caractère(s) de texte (Discord : ${prof.apiTextLength ?? "?"}, affiché par ton client : ${prof.clientTextLength ?? "?"}) — couleurs 3y3 ${Core.existingColors(bio) ? "présentes ✔" : "ABSENTES"}, bannière 3y3 ${bannerHash ? `présente (${bannerHash}) ✔` : "absente"}`);
            const backup = this.data("bioBackup", null);
            L.push(backup?.text ? `Sauvegarde de ta bio : ${backup.text.length} caractère(s) du ${new Date(backup.at).toLocaleString("fr-FR")}` : "Sauvegarde de ta bio : aucune pour l'instant (faite au premier changement)");
            const hosted = this.entries.filter(e => e.banner?.kind === "file" && !e.banner.hash).length + (this.globalBanner?.kind === "file" && !this.globalBanner.hash ? 1 : 0);
            if (hosted) L.push(`⚠ ${hosted} bannière(s) en fichier sans lien Imgur : elles ne peuvent pas s'afficher. Uploade-les sur imgur.com (New post) puis colle le lien avec 🔗 Bannière.`);
        } catch (e) { L.push(`Bio : lecture impossible — ${Api.describe(e)}`); }
        return L.join("\n");
    }

    // ---- UI
    getSettingsPanel() {
        return this.bd.React.createElement(SettingsPanel, { plugin: this });
    }
}

// ===========================================================================
//  PANNEAU DE RÉGLAGES (React) — composants définis au niveau du module pour
//  garder une identité stable entre les rendus (focus des champs, etc.)
// ===========================================================================
const ui = {
    React: () => BdApi.React,
    Button: () => BdApi.Components?.Button ?? "button",
    Switch: () => BdApi.Components?.Switch ?? null
};

function useAssetUrl(asset) {
    const React = ui.React();
    const [url, setUrl] = React.useState(null);
    const key = asset?.kind === "imgur" ? "imgur:" + asset.hash : (asset?.key ?? null);
    React.useEffect(() => {
        let alive = true, objectUrl = null;
        if (asset?.kind === "imgur" && asset.hash) {
            setUrl(Core.imgurUrl(asset.hash));
        } else {
            setUrl(null);
            if (asset?.key) {
                Browser.Assets.get(asset.key).then(blob => {
                    if (alive && blob) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); }
                }).catch(() => {});
            }
        }
        return () => { alive = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }, [key]);
    return url;
}

function PRThumb({ asset, banner, large }) {
    const React = ui.React();
    const url = useAssetUrl(asset);
    const [broken, setBroken] = React.useState(null); // url qui n'a pas pu être chargée
    const cls = "pr-thumb" + (banner ? " banner" : "") + (large ? " lg" : "");
    if (url && broken !== url) return React.createElement("img", { className: cls, src: url, onError: () => setBroken(url) });
    return React.createElement("div", { className: cls, title: url ? "Image introuvable sur Imgur (lien valide ?)" : undefined });
}

function PRSwatches({ colors }) {
    if (!colors) return null;
    const React = ui.React();
    return React.createElement("span", { className: "pr-sw", title: `Primaire ${colors.primary} · Accent ${colors.accent}` },
        React.createElement("i", { style: { background: colors.primary } }),
        React.createElement("i", { style: { background: colors.accent } }));
}

function PRRow({ label, note, children }) {
    const React = ui.React();
    return React.createElement("div", { className: "pr-row" },
        React.createElement("label", null, label, note ? React.createElement("div", { className: "pr-muted" }, note) : null),
        children);
}

function PRSwitch({ value, onChange, label, note }) {
    const React = ui.React();
    const Switch = ui.Switch();
    const text = React.createElement("label", null, label, note ? React.createElement("div", { className: "pr-muted" }, note) : null);
    if (!Switch) {
        return React.createElement("div", { className: "pr-row" }, text,
            React.createElement("input", { type: "checkbox", checked: !!value, onChange: e => onChange(e.target.checked) }));
    }
    return React.createElement("div", { className: "pr-row" }, text,
        React.createElement(Switch, { checked: !!value, onChange: v => onChange(v) }));
}

/** Bouton + champ fichier caché. */
function PRFileButton({ multiple, onFiles, disabled, title, children }) {
    const React = ui.React();
    const ref = React.useRef(null);
    return React.createElement(React.Fragment, null,
        React.createElement("input", {
            type: "file", accept: "image/*", multiple: !!multiple, className: "pr-file", ref,
            onChange: e => {
                const files = Array.from(e.target.files || []);
                e.target.value = "";
                if (files.length) onFiles(files);
            }
        }),
        React.createElement(ui.Button(), { size: "small", disabled: !!disabled, title, onClick: () => ref.current?.click() }, children));
}

/** Zone qui accepte des images glissées-déposées. */
function PRDropZone({ onFiles, disabled, children }) {
    const React = ui.React();
    const [over, setOver] = React.useState(false);
    return React.createElement("div", {
        className: "pr-drop" + (over ? " over" : ""),
        onDragOver: e => { if (e.dataTransfer?.types?.includes("Files")) { e.preventDefault(); setOver(true); } },
        onDragLeave: e => { if (!e.currentTarget.contains(e.relatedTarget)) setOver(false); },
        onDrop: e => {
            e.preventDefault();
            setOver(false);
            if (disabled) return;
            const files = Array.from(e.dataTransfer?.files || []).filter(f => f.type.startsWith("image/"));
            if (files.length) onFiles(files);
        }
    }, children);
}

function PRDuration({ value, onChange, disabled }) {
    const React = ui.React();
    return React.createElement("label", { className: "pr-dur", title: "Nombre de jours pendant lequel cette image reste en place" },
        React.createElement("input", {
            type: "number", className: "bd-text-input", min: 1, max: 365, value: value, disabled: !!disabled,
            onChange: e => onChange(Math.max(1, Math.min(365, Math.floor(+e.target.value || 1))))
        }), " jour(s)");
}

/** Deux sélecteurs de couleur + bouton « Auto ». */
function PRColorPickers({ colors, onChange, onAuto, disabled }) {
    const React = ui.React();
    const picker = (key, label) => React.createElement("input", {
        type: "color", title: `${label} ${colors[key]}`, value: colors[key], disabled: !!disabled,
        onChange: e => onChange({ [key]: e.target.value, auto: false })
    });
    return React.createElement("span", { className: "pr-colors" },
        picker("primary", "Couleur principale"), picker("accent", "Couleur d'accent"),
        onAuto ? React.createElement(ui.Button(), { size: "small", disabled: !!disabled, title: "Recalculer automatiquement depuis l'image", onClick: onAuto }, "Auto") : null);
}

/** Aperçu d'une carte de profil Discord (bannière + pp + dégradé du thème). */
function PRPreviewCard({ name, avatarAsset, bannerAsset, colors }) {
    const React = ui.React();
    const avatarUrl = useAssetUrl(avatarAsset);
    const bannerUrl = useAssetUrl(bannerAsset);
    const primary = colors?.primary ?? "#5865f2", accent = colors?.accent ?? "#eb459e";
    return React.createElement("div", { className: "pr-card", style: { background: `linear-gradient(180deg, ${primary}, ${accent})` } },
        React.createElement("div", { className: "pr-card-banner", style: bannerUrl ? { backgroundImage: `url("${bannerUrl}")` } : {} }),
        avatarUrl ? React.createElement("img", { className: "pr-card-avatar", src: avatarUrl }) : React.createElement("div", { className: "pr-card-avatar" }),
        React.createElement("div", { className: "pr-card-name" }, name),
        React.createElement("div", { className: "pr-card-bio" }, bannerAsset ? "Aperçu : bannière + thème (visibles avec YABDP4Nitro)" : "Aperçu : thème (visible avec YABDP4Nitro) — pas de bannière"),
        React.createElement("div", { className: "pr-card-sw", title: `${primary} → ${accent}` },
            React.createElement("span", { style: { background: primary } }), React.createElement("span", { style: { background: accent } })));
}

/**
 * Recadrage à l'ajout : cadre = ce que Discord montre (cercle pour une pp, bandeau 2,5:1 pour une
 * bannière). On glisse l'image dans le cadre et on règle le zoom ; onDone(File) reçoit l'image
 * recadrée (ou d'origine pour « Sans recadrer »), onDone(null) pour « Annuler ».
 */
function PRCropper({ file, kind, progress, onDone }) {
    const React = ui.React();
    const h = React.createElement;
    const banner = kind === "banner";
    const isGif = banner && (file.type === "image/gif" || /\.gif$/i.test(file.name || ""));
    const [bitmap, setBitmap] = React.useState(null);
    const [url, setUrl] = React.useState(null);
    const [zoom, setZoom] = React.useState(1);
    const [off, setOff] = React.useState({ x: 0.5, y: 0.5 });
    const [busy, setBusy] = React.useState(false);
    const [error, setError] = React.useState(null);
    const drag = React.useRef(null);
    React.useEffect(() => {
        let alive = true, objectUrl = null, bmp = null;
        (async () => {
            try {
                objectUrl = URL.createObjectURL(file);
                bmp = await createImageBitmap(file);
                if (!alive) { bmp.close(); URL.revokeObjectURL(objectUrl); return; }
                setBitmap(bmp);
                setUrl(objectUrl);
            } catch (e) { if (alive) setError(Api.describe(e)); }
        })();
        return () => { alive = false; if (bmp) bmp.close(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
    }, [file]);
    React.useEffect(() => {
        const onKey = e => { if (e.key === "Escape" && !busy) onDone(null); };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, [busy, onDone]);

    const wrapModal = content => h("div", { className: "pr-modal-bg", onClick: e => { if (e.target === e.currentTarget && !busy) onDone(null); } }, content);

    if (error) {
        return wrapModal(h("div", { className: "pr-crop" },
            h("div", { className: "pr-err" }, `Impossible de lire cette image (${file.name}) : ${error}`),
            h("div", { className: "pr-crop-foot" }, h("span"), h(ui.Button(), { size: "small", onClick: () => onDone(null) }, "Fermer"))));
    }
    if (!bitmap) return wrapModal(h("div", { className: "pr-crop pr-muted" }, `Chargement de ${file.name}…`));

    const w = bitmap.width, ih = bitmap.height;
    const region = Core.cropRegion(w, ih, kind, zoom, off.x, off.y);
    const Fw = banner ? 440 : 240, Fh = banner ? Math.round(440 / Core.BANNER_ASPECT) : 240;
    const scale = Fw / region.sw; // pixels du cadre pour 1 pixel de l'image
    const imgStyle = { position: "absolute", left: `${-region.sx * scale}px`, top: `${-region.sy * scale}px`, width: `${w * scale}px`, height: `${ih * scale}px`, maxWidth: "none", pointerEvents: "none", userSelect: "none" };
    const onDown = e => { drag.current = { x: e.clientX, y: e.clientY, ox: off.x, oy: off.y }; try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } };
    const onMove = e => {
        const d = drag.current;
        if (!d) return;
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        setOff({
            x: region.maxX > 0 ? Core.clamp01(d.ox - dx / scale / region.maxX) : d.ox,
            y: region.maxY > 0 ? Core.clamp01(d.oy - dy / scale / region.maxY) : d.oy
        });
    };
    const onUp = () => { drag.current = null; };
    const onWheel = e => {
        e.preventDefault();
        setZoom(z => Math.max(1, Math.min(4, +(z - Math.sign(e.deltaY) * 0.12).toFixed(2))));
    };
    const finish = async cropped => {
        setBusy(true);
        try {
            let out = file;
            if (cropped) {
                const { outW, outH } = Core.cropOutput(region, kind);
                const blob = await Browser.cropToBlob(bitmap, region, outW, outH);
                // même nom de base que l'original (l'entrée garde son nom), en PNG
                out = new File([blob], file.name.replace(/\.[^.]+$/, "") + ".png", { type: blob.type });
            }
            onDone(out);
        } catch (e) { setError(Api.describe(e)); setBusy(false); }
    };
    return wrapModal(h("div", { className: "pr-crop" },
        h("div", { className: "pr-crop-head" },
            h("div", { className: "pr-crop-title pr-h", style: { margin: 0, textTransform: "none", letterSpacing: 0 } },
                (banner ? "Recadrer la bannière" : "Recadrer la pp") + ` · ${file.name}` + (progress ? ` (${progress})` : "")),
            h(ui.Button(), { size: "small", disabled: busy, title: "Annuler (Échap)", onClick: () => onDone(null) }, "✕")),
        h("div", { className: "pr-crop-wrap" },
            h("div", { className: "pr-crop-frame" + (banner ? " banner" : ""), style: { width: Fw + "px", height: Fh + "px" },
                onPointerDown: onDown, onPointerMove: onMove, onPointerUp: onUp, onPointerCancel: onUp, onWheel },
                url ? h("img", { src: url, style: imgStyle, draggable: false }) : null)),
        h("div", { className: "pr-row" },
            h("label", { className: "pr-muted", style: { flex: "none" } }, "Zoom"),
            h("input", { type: "range", min: 1, max: 4, step: 0.01, value: zoom, style: { flex: 1 }, onChange: e => setZoom(+e.target.value) }),
            h("span", { className: "pr-muted", style: { flex: "none" } }, `×${zoom.toFixed(2)} · ${w}×${ih}`)),
        banner
            ? h("div", { className: "pr-row" }, h("span", { className: "pr-muted", style: { flex: "none" } }, "Position"),
                ...[["Haut", 0], ["Centrée", 0.5], ["Bas", 1]].map(([label, y]) => h(ui.Button(), { key: label, size: "small", look: "outlined", onClick: () => setOff({ x: 0.5, y }) }, label)))
            : h("div", { className: "pr-row" }, h("span", { className: "pr-muted", style: { flex: "none" } }, "Position"),
                h(ui.Button(), { size: "small", look: "outlined", onClick: () => setOff({ x: 0.5, y: 0.5 }) }, "Centrer")),
        h("div", { className: "pr-muted" }, isGif
            ? "GIF animé : « Garder le GIF animé » conserve l'animation ; recadrer le fige en image fixe (PNG)."
            : "Glisse l'image ou utilise la molette pour ajuster le cadrage."),
        h("div", { className: "pr-crop-foot" },
            h(ui.Button(), { size: "small", disabled: busy, onClick: () => onDone(null) }, "Annuler"),
            h("div", { className: "pr-btns" }, isGif
                ? [
                    h(ui.Button(), { key: "crop", size: "small", disabled: busy, onClick: () => finish(true) }, "Recadrer (image fixe)"),
                    h(ui.Button(), { key: "gif", size: "small", color: "brand", disabled: busy, onClick: () => finish(false) }, "Garder le GIF animé")
                ]
                : [
                    h(ui.Button(), { key: "raw", size: "small", disabled: busy, onClick: () => finish(false) }, "Sans recadrer"),
                    h(ui.Button(), { key: "crop", size: "small", color: "brand", disabled: busy, onClick: () => finish(true) }, "Valider le recadrage")
                ]))));;
}

/** Champ texte + bouton pour coller des liens Imgur (un par ligne). `onAdd` peut renvoyer une promesse. */
function PRLinkBox({ onAdd, placeholder, disabled, label = "Ajouter les liens" }) {
    const React = ui.React();
    const [value, setValue] = React.useState("");
    const add = () => {
        const r = onAdd(value);
        if (r && typeof r.then === "function") r.then(ok => { if (ok !== false) setValue(""); }, () => {});
        else if (r) setValue("");
    };
    return React.createElement("div", { className: "pr-linkbox" },
        React.createElement("textarea", { className: "bd-text-input", rows: 1, placeholder, value, disabled: !!disabled, onChange: e => setValue(e.target.value) }),
        React.createElement(ui.Button(), { size: "small", disabled: !!disabled || !value.trim(), onClick: add }, label));
}

/** Champ de secours quand le presse-papiers ne contient pas un lien Imgur : « OK » applique ET écrit dans Discord. */
function PREntryLinks({ entry, kind, applyLink, onClose, disabled }) {
    const React = ui.React();
    const h = React.createElement;
    const banner = kind === "banner";
    const [value, setValue] = React.useState(banner ? (entry.banner?.kind === "imgur" ? entry.banner.link : "") : (entry.avatarHash ? Core.imgurUrl(entry.avatarHash) : ""));
    const submit = () => applyLink(entry, kind, value.trim());
    return h("div", { className: "pr-links" },
        h("input", { type: "text", className: "bd-text-input", disabled: !!disabled,
            placeholder: banner ? "Lien Imgur de la bannière : https://imgur.com/…" : "Lien Imgur du GIF (pp 3y3) : https://imgur.com/…",
            value, onChange: e => setValue(e.target.value), onKeyDown: e => { if (e.key === "Enter") submit(); else if (e.key === "Escape" && onClose) onClose(); } }),
        h(ui.Button(), { size: "small", color: "brand", disabled: !value.trim() || !!disabled, onClick: submit }, banner ? "OK bannière" : "OK pp 3y3"),
        onClose ? h(ui.Button(), { size: "small", disabled: !!disabled, title: "Fermer", onClick: onClose }, "✕") : null);
}

function PRStylePicker({ plugin, entry, disabled, onSave, onClose }) {
    const React = ui.React(), h = React.createElement;
    const [style, setStyle] = React.useState(() => ({ decoration: null, effect: null, omitTheme: false, ...entry.style }));
    const [kind, setKind] = React.useState("decoration");
    const [query, setQuery] = React.useState("");
    const [limit, setLimit] = React.useState(36);
    const [items, setItems] = React.useState(null);
    const [bio, setBio] = React.useState(null);
    const [retry, setRetry] = React.useState(0);
    const avatar = useAssetUrl(entry.avatar);
    React.useEffect(() => {
        let alive = true;
        setItems(null);
        setBio(null);
        Api.loadCatalog().then(list => { if (alive) setItems(list); }, () => { if (alive) setItems([]); });
        Api.getMyProfile().then(profile => {
            if (alive) setBio(profile.apiBio == null && profile.clientTextLength == null ? false : profile.bio);
        }, () => { if (alive) setBio(false); });
        return () => { alive = false; };
    }, [retry]);
    const search = query.trim().toLowerCase();
    const matches = (items || []).filter(i => i.kind === kind && i.search.includes(search));
    const length = typeof bio === "string" ? plugin.stylePreview(entry, style, bio).length : null;
    const over = length > Core.BIO_LIMIT;
    const select = sku => setStyle({ ...style, [kind]: style[kind] === sku ? null : sku });
    const button = (label, fn, props = {}) => h("button", { type: "button", disabled, onClick: fn, ...props }, label);
    const category = (id, label) => {
        const sku = style[id];
        const name = items?.find(i => i.sku === sku)?.name || sku;
        return button([label, h("small", { key: "name" }, name || (id === "effect" ? "Aucun" : "Aucune"))],
            () => { setKind(id); setQuery(""); setLimit(36); },
            { "data-kind": id, "aria-pressed": kind === id, title: name || label });
    };
    return h("div", { className: "pr-style" },
        h("div", { className: "pr-style-tabs" }, category("decoration", "Décoration"), category("effect", "Effet de profil")),
        h("div", { className: "pr-links" },
            h("input", { type: "text", className: "bd-text-input", value: query, placeholder: "Rechercher par nom, collection ou identifiant…",
                "aria-label": "Recherche dans le catalogue", onChange: e => { setQuery(e.target.value); setLimit(36); } }),
            button("Retirer", () => select(null), { disabled: disabled || !style[kind] })),
        !items ? h("div", { className: "pr-muted" }, "Chargement du catalogue…") :
        !items.length || bio === false ? h("div", { className: "pr-err" }, bio === false ? "Bio inaccessible. " : "Catalogue indisponible. ", button("Réessayer", () => setRetry(retry + 1))) :
        !matches.length ? h("div", { className: "pr-muted" }, "Aucun résultat pour cette recherche.") :
        h("div", { className: "pr-gallery", key: kind + search },
            matches.slice(0, limit).map(item => button([
                h("span", { className: "pr-sample", key: "sample" },
                    kind === "decoration" && avatar ? h("img", { className: "pr-face", src: avatar, alt: "" }) : null,
                    item.src ? h("img", { src: item.src, loading: "lazy", alt: "", onError: e => { e.currentTarget.hidden = true; } }) : h("small", null, "Sans aperçu")),
                h("small", { key: "caption" }, item.name)
            ], () => select(item.sku), { key: item.sku, "data-sku": item.sku, title: item.name, "aria-pressed": style[kind] === item.sku })),
            matches.length > limit ? button("Afficher la suite", () => setLimit(limit + 36)) : null),
        plugin.settings.colorsEnabled || style.omitTheme || Core.existingColors(bio || "") ? h("label", { className: "pr-muted" },
            h("input", { type: "checkbox", checked: !!style.omitTheme, disabled, onChange: e => setStyle({ ...style, omitTheme: e.target.checked }) }),
            " Désactiver les couleurs 3y3 pour cette pp (jusqu’à 35 caractères libérés)") : null,
        h("div", { className: "pr-muted" }, "Visible avec YABDP4Nitro. Les choix remplacent les décorations et effets 3y3 de la bio."),
        h("div", { className: "pr-row" },
            h("strong", { className: over ? "pr-err" : "pr-muted", role: "status" }, length == null ? "Calcul de la bio…" :
                `Bio · ${length}/${Core.BIO_LIMIT}${over ? " · " + (length - Core.BIO_LIMIT) + " en trop" : ""}`),
            h(ui.Button(), { size: "small", color: "brand", disabled: disabled || length == null || over, onClick: () => onSave(style) },
                plugin.entries[plugin.state.activeIndex] === entry ? "Appliquer au profil" : "Enregistrer"),
            button("Annuler", onClose)));
}

function SettingsPanel({ plugin }) {
    const React = ui.React();
    const h = React.createElement;
    const Button = ui.Button();
    const [, setTick] = React.useState(0);
    const [tab, setTab] = React.useState("pps"); // "pps" | "settings" | "tools"
    const [busy, setBusy] = React.useState("");
    const [notice, setNotice] = React.useState(null);
    const [drag, setDrag] = React.useState(null); // { kind: "avatar"|"banner", index } pendant un déplacement
    const [styleFor, setStyleFor] = React.useState(null);
    const [linksFor, setLinksFor] = React.useState(null); // id de la pp dont les champs de lien sont ouverts
    const [diag, setDiag] = React.useState(null);
    const diagRef = React.useRef(null);
    const [crop, setCrop] = React.useState(null); // { files, i, kind, target } : recadrage en cours (modale centrée)
    const rerender = () => setTick(t => t + 1);
    React.useEffect(() => plugin.subscribe(rerender), [plugin]); // rotations automatiques, etc.

    const set = (key, value) => { plugin.setSetting(key, value); rerender(); };
    const run = async (label, fn, keepNotice = false) => {
        setBusy(label);
        if (!keepNotice) setNotice(null);
        const t0 = Date.now();
        plugin.trace(label, "début");
        // Garde-fou : quoi qu'il arrive, l'interface ne reste jamais grisée indéfiniment.
        const safety = setTimeout(() => {
            setBusy("");
            setNotice({ ok: false, text: `« ${label} » n'a pas abouti en 100 secondes — interface débloquée. Ouvre Outils & Bio → « Diagnostic ».` });
            rerender();
        }, 100000);
        try {
            await fn();
            plugin.trace(label, "terminé", `${Date.now() - t0} ms`);
        } catch (err) {
            const text = Api.describe(err);
            plugin.trace(label, "erreur", text);
            try { plugin.logErr(err); } catch (e) { /* ignore */ }
            setNotice({ ok: false, text });
        } finally {
            clearTimeout(safety);
            setBusy("");
            rerender();
        }
    };
    const selectEl = (value, onChange, options) => h("select", { className: "bd-select", value, onChange: e => onChange(e.target.value) },
        options.map(([v, label]) => h("option", { key: v, value: v }, label)));

    const s = plugin.settings;
    const minutes = Core.parseHHMM(s.time);
    const nowSlot = Core.slotNumber(Date.now(), minutes);
    const mode = s.bannerMode;
    const rotation = mode === "rotation";
    const dis = !!busy;
    const needLinks = !plugin.imgurClientId(); // les boutons « lien Imgur » ne servent qu'en secours si l'envoi direct est désactivé
    const preview = plugin.previewEntry();
    const previewBanner = preview ? plugin.bannerFor(preview.entry) : null;

    // ---- lignes d'état des deux pistes
    const trackStatus = (kind) => {
        const { items, st, enabled } = plugin.trackOf(kind);
        const label = kind === "avatar" ? "pp" : "bannière";
        if (!enabled || !items.length) return null;
        const manualNote = s.enabled ? "" : " (rotation automatique désactivée)";
        if (kind === "avatar" && !s.enabled) {
            const cur = st.activeIndex !== null && items[st.activeIndex] ? `pp active : #${st.activeIndex + 1} « ${items[st.activeIndex].name} ».` : "aucune pp appliquée pour l'instant.";
            return `Mode manuel — ${cur} Clique ▶ « Utiliser » sur une pp pour l'appliquer.`;
        }
        if (st.activeIndex === null || st.activeIndex >= items.length) {
            return `Aucune ${label} appliquée pour l'instant — première : #1 « ${items[0].name} » ${s.enabled ? "dès que possible." : "(rotation automatique désactivée)."}`;
        }
        const item = items[st.activeIndex];
        const plan = Core.walkSchedule(items.map(i => i.duration), plugin.slotsOf(kind), nowSlot, kind === "avatar" ? s.order : s.bannerOrder);
        const since = new Date(st.activeSinceMs);
        const head = `${label} #${st.activeIndex + 1} « ${item.name} » active depuis le ${Core.formatDateTime(since)}`;
        if (plan?.changed) {
            const retry = st.nextAttemptAt > Date.now() ? ` (nouvel essai à ${Core.formatDateTime(new Date(st.nextAttemptAt))})` : "";
            return `${head} — ${s.enabled ? "changement en attente" : "(rotation automatique désactivée)"} : #${plan.index + 1} « ${items[plan.index].name} »${retry}.`;
        }
        const end = Core.slotStart((plan?.sinceSlot ?? nowSlot) + plugin.clampDuration(item.duration), minutes);
        const nextIndex = plan ? (plan.index + 1) % items.length : 0;
        return head
            + (items.length > 1 ? ` — prochaine (#${nextIndex + 1} « ${items[nextIndex].name} ») le ${Core.formatDateTime(end)}.${manualNote}` : " — seule image de la liste.");
    };
    const statusA = trackStatus("avatar") || "Ajoute au moins une pp ci-dessous pour commencer.";
    const statusB = trackStatus("banner");
    const backup = plugin.data("bioBackup", null);
    const last = kind => plugin.lastResult[kind] ? h("div", { className: "pr-status " + (plugin.lastResult[kind].ok ? "pr-ok" : "pr-err") }, `Dernier lancement (${kind === "avatar" ? "pp" : "bannière"}) : ${plugin.lastResult[kind].text}${plugin.lastResult[kind].detail ? ` — ${plugin.lastResult[kind].detail}` : ""}`) : null;

    const Handle = (kind, i) => h("span", {
        className: "pr-idx pr-handle", title: "Glisser pour déplacer", draggable: true,
        onDragStart: e => { e.dataTransfer.setData("text/plain", String(i)); setDrag({ kind, index: i }); },
        onDragEnd: () => setDrag(null)
    }, "⠿");
    const Btn = (props, text) => h(Button, { size: "small", disabled: dis, ...props }, text);

    // ---- liens Imgur : « OK » (ou le bouton 🔗 qui lit le presse-papiers) applique ET écrit dans Discord
    const invalid = "Lien Imgur non reconnu — colle le lien d'une image ou d'une publication Imgur (https://imgur.com/… ou https://i.imgur.com/…)";
    const isActive = entry => plugin.state.activeIndex === plugin.entries.indexOf(entry);
    const globalAffectsActive = () => mode === "global" || (mode === "paired" && !plugin.entries[plugin.state.activeIndex]?.banner);
    const applyLink = async (entry, kind, text) => {
        plugin.trace(kind === "banner" ? "OK bannière" : "OK pp 3y3", "lien reçu", text.slice(0, 80));
        const hash = await plugin.resolveImgurHash(text);
        if (!hash) throw new Error(invalid);
        const direct = `https://i.imgur.com/${hash}.jpg`;
        if (kind === "banner") {
            if (!(await plugin.setBannerFor(entry, direct))) throw new Error(invalid);
            if (isActive(entry)) {
                const written = await plugin.publishBanner(entry);
                setNotice({ ok: true, text: `Bannière ${written} écrite dans ta bio (3y3) ✔` });
            } else {
                setNotice({ ok: true, text: `Bannière ${hash} rattachée à cette pp ✔ — elle s'appliquera quand cette pp sera active.` });
            }
        } else {
            plugin.setAvatarHash(entry, hash);
            if (isActive(entry)) {
                await plugin.publishAvatar3y3(entry);
                setNotice({ ok: true, text: `pp 3y3 ${hash} écrite dans ton statut (3y3) ✔` });
            } else {
                setNotice({ ok: true, text: `pp 3y3 ${hash} rattachée à cette pp ✔ — elle s'appliquera quand cette pp sera active.` });
            }
        }
        setLinksFor(null);
    };
    /** Lien du presse-papiers, par plusieurs moyens (chacun avec un délai court : rien ne doit rester bloqué). */
    const readClipboard = async () => {
        const attempts = [
            () => plugin.bd.Clipboard?.paste?.(),
            () => navigator.clipboard?.readText?.()
        ];
        for (const attempt of attempts) {
            try {
                const t = await Api.withTimeout(attempt, 2500, "presse-papiers");
                if (typeof t === "string" && t.trim()) return t;
            } catch (e) { plugin.trace("presse-papiers", "illisible", Api.describe(e)); }
        }
        return null;
    };
    const linkButton = (entry, kind) => Btn({
        title: kind === "banner"
            ? "Colle le lien Imgur d'une bannière (presse-papiers ou champ)"
            : "Colle le lien Imgur du GIF de la pp 3y3 (presse-papiers ou champ)",
        onClick: () => {
            if (linksFor?.id === entry.id && linksFor.kind === kind) { setLinksFor(null); return; }
            run("lien", async () => {
                const text = await readClipboard();
                if (text && (Core.imgurHashFromUrl(text) || Core.imgurPageUrl(text))) return applyLink(entry, kind, text);
                setLinksFor({ id: entry.id, kind });
            });
        }
    }, kind === "banner" ? "🔗 Bannière" : "🔗 GIF pp");
    const bannerFile = (target, file, label) => run("bannière", async () => {
        if (!(await (target ? plugin.setBannerFor(target, file) : plugin.setGlobalBanner(file)))) return;
        const publishNow = target ? isActive(target) : globalAffectsActive();
        try {
            if (publishNow) {
                const written = await plugin.publishBanner(target);
                setNotice({ ok: true, text: `${label} ${written} envoyée sur Imgur et écrite dans ta bio ✔` });
            } else {
                const asset = target ? target.banner : plugin.globalBanner;
                const hash = await plugin.hashForAsset(asset);
                if (!hash) throw new Error("Imgur");
                setNotice({ ok: true, text: `${label} ${hash} envoyée sur Imgur ✔ — ${target ? "elle s'appliquera quand cette pp sera active." : "elle servira pour les pps sans bannière propre."}` });
            }
        } catch (e) {
            setNotice({ ok: false, text: `${label} enregistrée, MAIS elle ne s'affichera pas : il lui faut un lien Imgur. ${plugin.imgurClientId() ? "Réessaie dans Outils & Bio avec « Envoyer les fichiers sur Imgur », ou" : "Active l'envoi direct (Réglages → Imgur), ou"} colle un lien https://imgur.com/… avec 🔗 Bannière${target ? " sur cette pp" : " (lien)"}.` });
        }
    });
    // ---- recadrage à l'ajout : modale centrée pour chaque fichier, puis livraison directe (sans double run)
    const startCrop = (files, kind, target) => { if (files.length) setCrop({ files, i: 0, kind, target }); };
    // Les fichiers d'un même lot sont livrés UN PAR UN et dans l'ordre du recadrage : deux imports lancés
    // en parallèle se terminent dans un ordre imprévisible (décodage, extraction des couleurs, IndexedDB),
    // et les pps se retrouvaient rangées dans le désordre.
    const delivery = React.useRef(Promise.resolve());
    const deliverCropped = (file, target) => {
        const job = () => {
            if (target.type === "avatar") return run("import", () => plugin.addAvatarFiles([file]), true);
            if (target.type === "entryBanner") return bannerFile(target.entry, file, "Bannière");
            if (target.type === "global") return bannerFile(null, file, "Bannière globale");
            return run("import", () => plugin.addBannerFiles([file]), true);
        };
        const p = delivery.current.then(job, job);
        delivery.current = p;
        return p;
    };
    const onCropDone = out => {
        const c = crop;
        if (!c) return;
        const rest = c.i + 1 < c.files.length ? { ...c, i: c.i + 1 } : null;
        setCrop(rest);
        if (out) deliverCropped(out, c.target);
    };

    // ---- liste des pps (cartes propres à 2 niveaux)
    const entries = plugin.entries.map((entry, i) => {
        const own = !!entry.banner;
        const active = isActive(entry);
        return h("div", {
            key: entry.id,
            className: "pr-entry" + (drag?.kind === "avatar" && drag.index === i ? " dragging" : "") + (active ? " active" : ""),
            onDragOver: e => { if (drag?.kind === "avatar") e.preventDefault(); },
            onDrop: e => {
                if (drag?.kind !== "avatar") return;
                e.preventDefault(); e.stopPropagation();
                if (drag.index !== i) { plugin.moveEntry(plugin.entries[drag.index], i - drag.index); rerender(); }
                setDrag(null);
            }
        },
            h("div", { className: "pr-entry-top" },
                Handle("avatar", i),
                h("span", { className: "pr-idx" }, i + 1),
                h(PRThumb, { asset: entry.avatar }),
                h("div", { className: "pr-name" }, entry.name,
                    active ? h("span", { className: "pr-badge ok" }, "Active") : null,
                    h("div", { className: "pr-muted" }, `${entry.avatar?.width ?? "?"}×${entry.avatar?.height ?? "?"}${entry.avatarHash ? " · pp 3y3 ✓" : ""}${mode === "paired" && !own && plugin.globalBanner ? " · bannière globale" : ""}`)),
                s.enabled ? h(PRDuration, { value: entry.duration, disabled: dis, onChange: v => { plugin.setDuration(entry, v); rerender(); } }) : null,
                mode === "paired" && own ? h(PRThumb, { asset: entry.banner, banner: true }) : null,
                h("div", { className: "pr-btns" },
                    Btn({ color: "brand", title: "Utiliser cette pp maintenant (pp + sa bannière + couleurs)", onClick: () => run("apply", () => plugin.applyEntry(entry)) }, "▶ Utiliser"),
                    Btn({ color: "red", title: "Supprimer cette pp", onClick: () => run("suppression", () => plugin.removeEntry(entry)) }, "✕"))),
            h("div", { className: "pr-entry-sub" },
                entry.avatar?.colors ? h(PRColorPickers, {
                    colors: entry.avatar.colors, disabled: dis,
                    onChange: patch => { plugin.setEntryColors(entry, patch); rerender(); },
                    onAuto: () => run("couleurs", () => plugin.resetEntryColors(entry))
                }) : h("span"),
                h("div", { className: "pr-btns" },
                    Btn({ title: "Décoration et effet de profil", onClick: () => setStyleFor(styleFor === entry.id ? null : entry.id) },
                        "Déco & effet" + (entry.style?.decoration || entry.style?.effect ? " ✓" : "")),
                    mode === "paired" ? h(PRFileButton, { disabled: dis, title: "Choisir une image de bannière (recadrage + envoi sur Imgur)", onFiles: files => startCrop(files, "banner", { type: "entryBanner", entry }) }, "🖼 Bannière") : null,
                    mode === "paired" && needLinks ? linkButton(entry, "banner") : null,
                    s.avatar3y3 ? linkButton(entry, "avatar") : null,
                    own ? Btn({ title: "Retirer la bannière de cette pp", onClick: () => run("bannière", async () => { await plugin.clearBanner(entry); if (isActive(entry)) { try { await plugin.publishBanner(entry); } catch (e) { /* la bio garde l'ancienne bannière */ } } }) }, "✕ banner") : null,
                    Btn({ disabled: dis || i === 0, title: "Monter", onClick: () => { plugin.moveEntry(entry, -1); rerender(); } }, "▲"),
                    Btn({ disabled: dis || i === plugin.entries.length - 1, title: "Descendre", onClick: () => { plugin.moveEntry(entry, 1); rerender(); } }, "▼"))),
            styleFor === entry.id ? h(PRStylePicker, {
                plugin, entry, disabled: dis, onClose: () => setStyleFor(null),
                onSave: style => run("apparence", async () => {
                    const applied = await plugin.saveStyle(entry, style);
                    setStyleFor(null);
                    setNotice({ ok: true, text: applied ? "Apparence appliquée à ton profil." : "Apparence enregistrée pour cette pp." });
                })
            }) : null,
            linksFor?.id === entry.id && (linksFor.kind !== "banner" || needLinks) ? h(PREntryLinks, { key: "links:" + linksFor.kind, entry, kind: linksFor.kind, disabled: dis, onClose: () => setLinksFor(null), applyLink: (e, k, t) => run("lien", () => applyLink(e, k, t)) }) : null,
            (mode === "paired" && entry.banner?.kind === "file" && !entry.banner.hash && !plugin.imgurClientId())
                ? h("div", { className: "pr-links" },
                    h("span", { className: "pr-err" }, `⚠ Bannière « ${entry.banner.name || "fichier"} » : un fichier ne peut pas s'afficher (il faut un lien Imgur). Active l'envoi direct dans Réglages ou colle un lien avec 🔗 Bannière.`),
                    h(Button, { size: "small", disabled: dis, title: "Ouvre imgur.com dans ton navigateur", onClick: () => { try { window.open("https://imgur.com/upload", "_blank"); } catch (e) { /* navigateur bloqué */ } } }, "Ouvrir imgur.com"))
                : null
        );
    });

    // ---- liste des bannières en rotation
    const banners = plugin.banners.map((item, i) => {
        const active = plugin.state.banner.activeIndex === i;
        return h("div", {
            key: item.id,
            className: "pr-entry" + (drag?.kind === "banner" && drag.index === i ? " dragging" : "") + (active ? " active" : ""),
            onDragOver: e => { if (drag?.kind === "banner") e.preventDefault(); },
            onDrop: e => {
                if (drag?.kind !== "banner") return;
                e.preventDefault(); e.stopPropagation();
                if (drag.index !== i) { plugin.moveBanner(plugin.banners[drag.index], i - drag.index); rerender(); }
                setDrag(null);
            }
        },
            h("div", { className: "pr-entry-top" },
                Handle("banner", i),
                h("span", { className: "pr-idx" }, i + 1),
                h(PRThumb, { asset: item.asset, banner: true }),
                h("div", { className: "pr-name" }, item.name,
                    active ? h("span", { className: "pr-badge ok" }, "Active") : null,
                    h("div", { className: "pr-muted" }, item.asset?.kind === "imgur" ? "lien Imgur" : item.asset?.hash ? "fichier · Imgur ✓" : "fichier (non envoyé sur Imgur)")),
                item.asset?.colors ? h(PRSwatches, { colors: item.asset.colors }) : null,
                h(PRDuration, { value: item.duration, disabled: dis, onChange: v => { plugin.setDuration(item, v); rerender(); } }),
                h("div", { className: "pr-btns" },
                    Btn({ disabled: dis || i === 0, title: "Monter", onClick: () => { plugin.moveBanner(item, -1); rerender(); } }, "▲"),
                    Btn({ disabled: dis || i === plugin.banners.length - 1, title: "Descendre", onClick: () => { plugin.moveBanner(item, 1); rerender(); } }, "▼"),
                    Btn({ color: "red", title: "Supprimer", onClick: () => run("suppression", () => plugin.removeBanner(item)) }, "✕"))));
    });

    const gb = plugin.globalBanner;
    const showGlobal = mode === "paired" || mode === "global";
    const TabBtn = (id, label) => h("button", { type: "button", className: "pr-tab" + (tab === id ? " active" : ""), onClick: () => setTab(id) }, label);

    return h("div", { className: "pr-root" },
        // ---- En-tête : aperçu + bandeau d'état + onglets
        preview ? h(PRPreviewCard, { key: preview.entry.id, name: plugin.myName(), avatarAsset: preview.entry.avatar, bannerAsset: previewBanner, colors: preview.entry.avatar?.colors }) : null,
        h("div", { className: "pr-topbar" },
            h("div", { style: { flex: "1 1 260px" } },
                h("div", { className: "pr-muted", style: { color: "var(--text-normal)" } }, statusA),
                statusB ? h("div", { className: "pr-muted" }, statusB) : null),
            h("div", { className: "pr-btns" },
                h(Button, { size: "small", color: "brand", disabled: dis || !plugin.entries.length, onClick: () => run("apply", () => plugin.rotate({ manual: true })) }, busy === "apply" ? "Application…" : "Appliquer la pp suivante maintenant"),
                rotation ? h(Button, { size: "small", color: "brand", disabled: dis || !plugin.banners.length, onClick: () => run("applyBanner", () => plugin.rotateBanner({ manual: true })) }, busy === "applyBanner" ? "Application…" : "Appliquer la bannière suivante maintenant") : null)),
        notice ? h("div", { className: "pr-status " + (notice.ok ? "pr-ok" : "pr-err") }, notice.text) : null,

        h("div", { className: "pr-tabs" },
            TabBtn("pps", `Mes pps (${plugin.entries.length})`),
            TabBtn("settings", "Réglages"),
            TabBtn("tools", "Outils & Bio")),

        // ==== ONGLET 1 : MES PPS & BANNIÈRES
        tab === "pps" ? h(React.Fragment, null,
            h(PRDropZone, { disabled: dis, onFiles: files => startCrop(files, "avatar", { type: "avatar" }) },
                h("div", { className: "pr-drop-bar" },
                    h(PRFileButton, { multiple: true, disabled: dis, onFiles: files => startCrop(files, "avatar", { type: "avatar" }) }, busy === "import" ? "Import…" : "Ajouter des pps"),
                    h("span", { className: "pr-muted" }, "Ou glisse-dépose des images ici · recadrage rond intégré")),
                entries.length ? h("div", null, entries) : h("div", { className: "pr-empty" }, "Aucune pp pour l'instant. Clique « Ajouter des pps » ou glisse tes images ci-dessus.")),

            rotation ? h("div", { className: "pr-box" },
                h("div", { className: "pr-box-title" }, `Bannières en rotation (${plugin.banners.length})`),
                h(PRDropZone, { disabled: dis, onFiles: files => startCrop(files, "banner", { type: "rotation" }) },
                    h("div", { className: "pr-drop-bar" },
                        h(PRFileButton, { multiple: true, disabled: dis, onFiles: files => startCrop(files, "banner", { type: "rotation" }) }, "Ajouter des fichiers"),
                        h("span", { className: "pr-muted" }, "Tournent indépendamment des pps.")),
                    needLinks ? h(PRLinkBox, { disabled: dis, placeholder: "Colle des liens Imgur, un par ligne (https://imgur.com/…)", label: "Ajouter les liens",
                        onAdd: text => run("liens", async () => {
                            const r = await plugin.addBannerLinks(text);
                            rerender();
                            if (!r.added) { setNotice({ ok: false, text: "Aucun lien Imgur reconnu dans ce qui est collé." }); return; }
                            setNotice({ ok: true, text: `${r.added} bannière(s) ajoutée(s)${r.invalid ? ` — ${r.invalid} lien(s) non reconnu(s)` : ""}.` });
                            if (plugin.state.banner.activeIndex === null) await plugin.rotateBanner({ manual: true });
                        }, true).then(() => true, () => false) }) : null,
                    h("div", { style: { marginTop: "8px" } }, banners))) : null,

            showGlobal ? h("div", { className: "pr-box" },
                h("div", { className: "pr-box-title" }, mode === "paired" ? "Bannière globale (par défaut si une pp n'a pas la sienne)" : "Bannière globale"),
                gb ? h("div", { className: "pr-entry-top" },
                    h(PRThumb, { asset: gb, banner: true }),
                    h("div", { className: "pr-name" }, gb.name || (gb.kind === "imgur" ? `Imgur ${gb.hash}` : "Bannière"),
                        h("div", { className: "pr-muted" }, `${gb.width ? `${gb.width}×${gb.height} · ` : ""}${gb.kind === "imgur" ? "lien Imgur" : gb.hash ? "fichier · Imgur ✓" : "fichier (non envoyé sur Imgur)"}`)),
                    gb.colors ? h(PRSwatches, { colors: gb.colors }) : null,
                    h(Button, { size: "small", color: "red", disabled: dis, onClick: () => run("bannière", async () => { await plugin.clearGlobalBanner(); if (globalAffectsActive()) { try { await plugin.publishBanner(null); } catch (e) { /* bio inchangée */ } } }) }, "Retirer")) : null,
                h("div", { className: "pr-row" },
                    h(PRFileButton, { disabled: dis, onFiles: files => startCrop(files, "banner", { type: "global" }) }, gb ? (needLinks ? "Remplacer (fichier)" : "Remplacer la bannière") : (needLinks ? "Bannière globale (fichier)" : "Choisir une bannière globale")),
                    needLinks ? h("div", { style: { flex: 1, minWidth: "220px" } },
                        h(PRLinkBox, { disabled: dis, placeholder: "ou lien Imgur (https://imgur.com/…)", label: gb ? "Remplacer (lien)" : "Bannière globale (lien)",
                            onAdd: text => run("bannière", async () => {
                                const hash = await plugin.resolveImgurHash(text.trim());
                                if (!hash) throw new Error(invalid);
                                plugin.globalBanner = { kind: "imgur", hash, link: Core.imgurUrl(hash), colors: null };
                                plugin.saveEntries();
                                rerender();
                                if (globalAffectsActive()) {
                                    const written = await plugin.publishBanner(null);
                                    setNotice({ ok: true, text: `Bannière globale ${written} écrite dans ta bio (3y3) ✔` });
                                } else {
                                    setNotice({ ok: true, text: `Bannière globale ${hash} enregistrée ✔ — elle servira pour les pps sans bannière propre.` });
                                }
                            }).then(() => true, () => false) })) : null)) : null) : null,

        // ==== ONGLET 2 : RÉGLAGES
        tab === "settings" ? h(React.Fragment, null,
            h("div", { className: "pr-box" },
                h("div", { className: "pr-box-title" }, "Rotation"),
                h(PRSwitch, { value: s.enabled, onChange: v => set("enabled", v), label: "Rotation automatique activée",
                    note: s.enabled ? "Change de pp à l'heure choisie (rattrape si Discord était fermé)." : "Mode manuel : rien ne change sans toi, utilise ▶ Utiliser." }),
                s.enabled ? h(PRRow, { label: "Heure de changement", note: "Heure locale du PC." },
                    h("input", { type: "time", className: "bd-text-input", value: s.time, onChange: e => set("time", e.target.value || "00:00") })) : null,
                s.enabled ? h(PRRow, { label: "Ordre des pps" },
                    selectEl(s.order, v => set("order", v), [["sequential", "Dans l'ordre (1 → 2 → 3…)"], ["random", "Aléatoire"]])) : null,
                h(PRRow, { label: "Taille de la pp envoyée" },
                    selectEl(String(s.avatarSize), v => set("avatarSize", +v), [["512", "512 px"], ["1024", "1024 px"]]))),

            h("div", { className: "pr-box" },
                h("div", { className: "pr-box-title" }, "Profil & couleurs (YABDP4Nitro)"),
                h(PRSwitch, { value: s.avatarReal, onChange: v => set("avatarReal", v), label: "Changer la vraie pp",
                    note: "Visible par tout le monde." }),
                h(PRSwitch, { value: s.avatar3y3, onChange: v => {
                    set("avatar3y3", v);
                    if (!v) run("statut", async () => {
                        const r = await plugin.clearStatus3y3();
                        if (r.had3y3) setNotice({ ok: true, text: "Caractères invisibles 3y3 retirés de ton statut personnalisé ✔" });
                    }, true);
                }, label: "Aussi la pp en 3y3 dans le statut (GIF animés sans Nitro)",
                    note: "Visible avec YABDP4Nitro (lien Imgur d'un GIF sur la pp). Désactivé = aucun caractère invisible dans ton statut." }),
                h(PRSwitch, { value: s.colorsEnabled, onChange: v => set("colorsEnabled", v), label: "Couleurs du thème automatiques (3y3)",
                    note: "Extraites de l'image, cachées en 3y3 dans la bio (visible avec YABDP4Nitro / Vencord)." }),
                h(PRSwitch, { value: s.accentColorReal !== false, onChange: v => set("accentColorReal", v), label: "Changer la vraie couleur de bannière",
                    note: "Couleur unie en haut du profil Discord (sans Nitro), visible par tout le monde." }),
                h(PRRow, { label: "Source des couleurs" },
                    selectEl(s.colorSource, v => set("colorSource", v), [["avatar", "La pp"], ["banner", "La bannière"]])),
                h(PRRow, { label: "Style des couleurs", note: "Vif · Doux · Sombre. Recalcule les pps en mode Auto." },
                    selectEl(s.colorStyle, v => run("couleurs", async () => {
                        plugin.settings.colorStyle = v; plugin.saveSettings();
                        const r = await plugin.recomputeAutoColors();
                        setNotice({ ok: true, text: `Couleurs recalculées (${r.done} image(s), ${r.failed} échec(s)).` });
                    }), [["vibrant", "Vif"], ["natural", "Doux"], ["dark", "Sombre"]])),
                h(PRRow, { label: "Bannière de profil" },
                    selectEl(mode, v => set("bannerMode", v), BANNER_MODES)),
                rotation ? h(PRRow, { label: "Ordre des bannières" },
                    selectEl(s.bannerOrder, v => set("bannerOrder", v), [["sequential", "Dans l'ordre"], ["random", "Aléatoire"]])) : null),

            h("div", { className: "pr-box" },
                h("div", { className: "pr-box-title" }, "Imgur"),
                h(PRSwitch, { value: s.directUpload !== false, onChange: v => set("directUpload", v), label: "Envoi direct sur Imgur (sans rien coller)",
                    note: "Envoie tes fichiers bannières/3y3 en anonyme via imgur.com (non officiel, supprimés d'Imgur quand retirés du plugin)." }),
                h(PRRow, { label: "Client-ID Imgur personnel", note: "Facultatif (uniquement si tu en as déjà un d'avant 2025)." },
                    h("input", { type: "text", className: "bd-text-input", style: { width: "220px" }, placeholder: "Client-ID Imgur (optionnel)", defaultValue: s.imgurClientId,
                        onBlur: e => { plugin.settings.imgurClientId = e.target.value.trim(); plugin.saveSettings(); rerender(); } })))) : null,

        // ==== ONGLET 3 : OUTILS & BIO
        tab === "tools" ? h(React.Fragment, null,
            h("div", { className: "pr-box" },
                h("div", { className: "pr-box-title" }, "Protection de ta bio"),
                h("div", { className: "pr-muted" }, backup?.text
                    ? `Ton texte (${backup.text.length} car.) est conservé à chaque changement et sauvegardé — le plugin ne le raccourcit jamais.`
                    : "Ton texte est conservé à chaque changement (le plugin refuse d'en écrire un plus court)."),
                h("div", { className: "pr-btns" },
                    backup?.text ? h(Button, { size: "small", color: "brand", disabled: dis, title: "Réécrit ta bio avec le texte sauvegardé (couleurs et bannière 3y3 conservées)", onClick: () => run("bio", async () => { await plugin.restoreBio(); setNotice({ ok: true, text: `Ta bio a été réécrite avec ton texte sauvegardé (${backup.text.length} car.) ✔` }); }) }, "Restaurer ma bio") : null,
                    backup?.text ? h(Button, { size: "small", disabled: dis, title: "Si tu as supprimé ta bio volontairement", onClick: () => run("bio", async () => { plugin.forgetBioBackup(); setNotice({ ok: true, text: "Sauvegarde de la bio oubliée." }); }) }, "Oublier la sauvegarde") : null,
                    h(Button, { size: "small", disabled: dis, title: "Supprime les caractères invisibles 3y3 ajoutés dans ton statut personnalisé", onClick: () => run("statut", async () => {
                        const r = await plugin.clearStatus3y3();
                        setNotice({ ok: true, text: r.had3y3 ? "Caractères invisibles 3y3 retirés de ton statut ✔" : "Ton statut ne contient aucun caractère invisible 3y3." });
                    }) }, "Nettoyer le statut (retirer 3y3)"))),

            h("div", { className: "pr-box" },
                h("div", { className: "pr-box-title" }, "Activité & Imgur"),
                last("avatar"), last("banner"),
                (!plugin.lastResult.avatar && !plugin.lastResult.banner) ? h("div", { className: "pr-muted" }, "Aucun changement enregistré pour l'instant.") : null,
                (s.imgurClientId || s.directUpload !== false) ? h("div", { className: "pr-btns" },
                    h(Button, { size: "small", disabled: dis, title: "Envoie sur Imgur les fichiers qui n'y sont pas encore", onClick: () => run("imgur", async () => {
                        const r = await plugin.uploadFilesToImgur();
                        setNotice({ ok: r.failed === 0, text: `Imgur : ${r.ok} fichier(s) envoyé(s), ${r.failed} échec(s).` });
                    }) }, "Envoyer les fichiers sur Imgur")) : null),

            h("div", { className: "pr-box" },
                h("div", { className: "pr-box-title" }, "Diagnostic"),
                h("div", { className: "pr-btns" },
                    h(Button, { size: "small", disabled: dis, title: "Vérifie ce que répond Discord et ce que ton client affiche", onClick: () => run("diagnostic", async () => setDiag(await plugin.diagnose())) }, busy === "diagnostic" ? "Vérification…" : "Diagnostic"),
                    diag ? h(Button, { size: "small", onClick: () => {
                        let copied = false;
                        try { copied = plugin.bd.Clipboard?.copy?.(diag) !== false; } catch (e) { copied = false; }
                        if (!copied && diagRef.current) { const range = document.createRange(); range.selectNodeContents(diagRef.current); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(range); }
                        setNotice({ ok: true, text: copied ? "Diagnostic copié dans le presse-papiers." : "Diagnostic sélectionné : fais Ctrl+C." });
                    } }, "Copier le diagnostic") : null),
                diag ? h("pre", { className: "pr-diag", ref: diagRef }, diag) : null)) : null,

        // ---- Modale de recadrage (centrée à l'écran, toujours visible quel que soit le scroll)
        crop ? h(PRCropper, { key: `${crop.i}:${crop.files[crop.i].name}:${crop.kind}`, file: crop.files[crop.i], kind: crop.kind, progress: crop.files.length > 1 ? `${crop.i + 1}/${crop.files.length}` : null, onDone: onCropDone }) : null
    );
}

module.exports = ProfileRotator;
