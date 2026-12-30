"use strict";
// nsx-freecam (client)
// Une caméra libre (Camera.activate / setPose) qui part de la vue du joueur et reste dans une sphère autour du
// personnage, figé et toujours vulnérable. Chaque déplacement est tracé dans la collision du jeu (World.lineTrace) :
// la caméra s'arrête avant les murs, glisse le long d'eux et garde une hauteur minimale au-dessus du sol.
// L'interface est cachée par nsx-pause (export hideInterface) ; sans lui, par les groupes du HUD et le chat.
(() => {
    const RESOURCE = "nsx-freecam";
    const VIEW_URL = "fw://resources/nsx-freecam/dist/index.html";
    const VIEW_Z_INDEX = 45;
    const TICK_MS = 16;
    const LOOK_PITCH_LIMIT = 85;
    // Point visé sur le personnage (au-dessus du centre de la capsule), pour la mise au point
    const FOCUS_RAISE_CM = 55;

    const isNative = (value) => value !== null && value !== undefined && (typeof value === "object" || typeof value === "function");
    const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
    const errorText = (error) => (error && error.message ? error.message : String(error));

    function parse(raw) {
        if (raw && typeof raw === "object") return raw;
        try {
            return JSON.parse(String(raw || "{}")) || {};
        } catch (_) {
            return {};
        }
    }

    // ---------------------------------------------------------------- vecteurs (centimètres)
    const vec = (x = 0, y = 0, z = 0) => ({ x, y, z });
    const add = (a, b) => vec(a.x + b.x, a.y + b.y, a.z + b.z);
    const sub = (a, b) => vec(a.x - b.x, a.y - b.y, a.z - b.z);
    const scale = (a, k) => vec(a.x * k, a.y * k, a.z * k);
    const dot = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;
    const length = (a) => Math.sqrt(dot(a, a));
    const normalize = (a) => {
        const l = length(a);
        return l > 1e-6 ? scale(a, 1 / l) : vec();
    };
    const finiteVec = (value) => value && [value.x, value.y, value.z].every((n) => Number.isFinite(Number(n))) ? vec(Number(value.x), Number(value.y), Number(value.z)) : null;

    // ---------------------------------------------------------------- réglages (envoyés par le serveur à chaque ouverture)
    const DEFAULT_KEYS = {
        toggle: "f6",
        forward: "w",
        back: "s",
        left: "a",
        right: "d",
        up: "space",
        down: "ctrl",
        boost: "shift",
        slow: "alt",
        rollLeft: "q",
        rollRight: "e",
        reset: "r",
        blur: "b",
        help: "h",
    };
    const KEY_LABELS = {
        toggle: "Ouvrir ou fermer la caméra libre",
        forward: "Avancer",
        back: "Reculer",
        left: "Gauche",
        right: "Droite",
        up: "Monter",
        down: "Descendre",
        boost: "Rapide",
        slow: "Lent",
        rollLeft: "Incliner à gauche",
        rollRight: "Incliner à droite",
        reset: "Réinitialiser l'objectif",
        blur: "Flou de profondeur",
        help: "Afficher ou cacher l'aide",
    };
    let toggleKey = DEFAULT_KEYS.toggle;
    let settings = null;

    // ---------------------------------------------------------------- touches (Options > Contrôles > Caméra libre)
    function keybindsApi() {
        return typeof Keybinds !== "undefined" && isNative(Keybinds) && typeof Keybinds.define === "function" ? Keybinds : null;
    }

    let keysDefined = false;
    let definedIds = new Set(); // touches acceptées par Keybinds.define (les autres passent par Key.bind)
    let definedFor = "";
    let toggleFallback = null;
    function defineKeys() {
        if (definedFor === toggleKey) return;
        definedFor = toggleKey;
        if (toggleFallback) {
            try {
                Key.unbind(toggleFallback, "down", onToggleKey);
            } catch (_) {
            }
            toggleFallback = null;
        }
        const api = keybindsApi();
        keysDefined = false;
        definedIds = new Set();
        if (api) {
            for (const [id, key] of Object.entries({ ...DEFAULT_KEYS, toggle: toggleKey })) {
                if (!key) continue;
                try {
                    api.define(`freecam-${id}`, { label: KEY_LABELS[id], category: "Caméra libre", key });
                    definedIds.add(id);
                } catch (error) {
                    console.warn(`[${RESOURCE}] Keybinds.define a refusé "${key}" : ${errorText(error)}`);
                }
            }
            keysDefined = definedIds.size > 0;
        }
        if (!definedIds.has("toggle") && toggleKey) {
            try {
                Key.bind(toggleKey, "down", onToggleKey);
                toggleFallback = toggleKey;
            } catch (error) {
                console.warn(`[${RESOURCE}] Touche "${toggleKey}" indisponible : ${errorText(error)}`);
            }
        }
    }

    // Touche choisie par le joueur (physique, nom Key.bind) : relue à chaque ouverture
    let keyCache = {};
    function readKeys() {
        const api = keybindsApi();
        const next = {};
        for (const [id, fallback] of Object.entries({ ...DEFAULT_KEYS, toggle: toggleKey })) {
            let key = fallback;
            if (definedIds.has(id) && api && typeof api.getKey === "function") {
                try {
                    key = api.getKey(`freecam-${id}`) || fallback;
                } catch (_) {
                }
            }
            next[id] = String(key || "").toLowerCase();
        }
        keyCache = next;
    }

    function held(id) {
        const key = keyCache[id];
        if (!key) return false;
        try {
            return Key.isDown(key) === true;
        } catch (_) {
            return false;
        }
    }

    const FRENCH_KEYS = { space: "Espace", spacebar: "Espace", shift: "Maj", "left shift": "Maj", ctrl: "Ctrl", control: "Ctrl", "left ctrl": "Ctrl", alt: "Alt", "left alt": "Alt", escape: "Échap", esc: "Échap", enter: "Entrée", tab: "Tab" };
    function keyLabel(key) {
        let label = String(key || "");
        try {
            label = String(Key.getLabel(key) || label);
        } catch (_) {
        }
        return FRENCH_KEYS[label.toLowerCase()] || FRENCH_KEYS[String(key).toLowerCase()] || label.toUpperCase();
    }

    // ---------------------------------------------------------------- page (aide et légendes)
    let view = -1;
    let pageReady = false;
    let pageQueue = [];
    function toPage(name, payload) {
        if (view < 0 || !pageReady) {
            pageQueue.push([name, payload]);
            if (pageQueue.length > 8) pageQueue.shift();
            return;
        }
        try {
            Web.emit(view, name, payload);
        } catch (_) {
        }
    }
    function ensureView() {
        if (view >= 0) return view;
        try {
            view = Web.createView(VIEW_URL, { visible: false, focus: false, zIndex: VIEW_Z_INDEX });
        } catch (_) {
            view = -1;
        }
        if (view < 0) return view;
        Web.on(view, "ready", () => {
            pageReady = true;
            for (const [name, payload] of pageQueue.splice(0)) toPage(name, payload);
        });
        return view;
    }
    function showView(on) {
        if (ensureView() < 0) return;
        try {
            if (on) Web.showView(view);
            else Web.hideView(view);
        } catch (_) {
        }
    }

    function helpPayload() {
        const k = (id) => keyLabel(keyCache[id]);
        const rows = [
            { keys: [k("forward"), k("left"), k("back"), k("right")], text: "Se déplacer" },
            { keys: ["Souris"], text: "Regarder" },
            { keys: [k("up"), k("down")], text: "Monter, descendre" },
            { keys: [k("boost"), k("slow")], text: "Rapide, lent" },
            { keys: ["Molette"], text: "Zoom" },
            { keys: [k("rollLeft"), k("rollRight")], text: "Incliner" },
        ];
        if (settings && settings.apertures.length) rows.push({ keys: [k("blur")], text: "Flou" });
        rows.push({ keys: [k("reset")], text: "Réinitialiser" });
        rows.push({ keys: ["Échap", k("toggle")], text: "Quitter" });
        return { rows, helpKey: k("help") };
    }

    let captionText = "";
    function caption(text) {
        captionText = text;
        toPage("fc-caption", { text });
    }

    // ---------------------------------------------------------------- interface cachée
    // Le menu pause du jeu reste fermé pendant la séance : Échap ne fait que quitter la caméra libre.
    // Game.setPauseMenuEnabled est tenu par ressource : rendu un peu après la sortie (Échap encore enfoncée).
    let pauseHeld = false;
    let pauseTimer = null;
    function holdGamePause(on) {
        if (pauseTimer) clearTimeout(pauseTimer);
        pauseTimer = null;
        const apply = (hold) => {
            if (hold === pauseHeld) return;
            try {
                if (typeof Game.setPauseMenuEnabled === "function") Game.setPauseMenuEnabled(!hold);
                pauseHeld = hold;
            } catch (_) {
            }
        };
        if (on) apply(true);
        else pauseTimer = setTimeout(() => {
            pauseTimer = null;
            apply(false);
        }, 700);
    }

    function hideInterface(on) {
        holdGamePause(on);
        try {
            const hide = Exports.get("nsx-pause", "hideInterface");
            if (typeof hide === "function") {
                hide(RESOURCE, on);
                return;
            }
        } catch (_) {
        }
        // Sans nsx-pause : les groupes du HUD du jeu et le chat
        try {
            if (typeof Hud !== "undefined" && isNative(Hud) && typeof Hud.groups === "function") {
                for (const name of Hud.groups() || []) {
                    try {
                        if (on) Hud.hideGroup(String(name));
                        else Hud.showGroup(String(name));
                    } catch (_) {
                    }
                }
            }
        } catch (_) {
        }
        try {
            if (typeof Chat !== "undefined" && isNative(Chat) && typeof Chat.setUIVisible === "function") Chat.setUIVisible(!on);
        } catch (_) {
        }
    }

    // ---------------------------------------------------------------- état du personnage
    function pawnPosition() {
        try {
            return finiteVec(LocalPlayer.getPosition());
        } catch (_) {
            return null;
        }
    }
    function health() {
        try {
            const value = Number(LocalPlayer.stateInfo.getHealth());
            return Number.isFinite(value) ? value : null;
        } catch (_) {
            return null;
        }
    }
    function dead() {
        try {
            const info = LocalPlayer.stateInfo;
            if (info && typeof info.isDead === "function" && info.isDead() === true) return true;
            if (info && typeof info.isNearDeathKneeling === "function" && info.isNearDeathKneeling() === true) return true;
        } catch (_) {
        }
        return false;
    }
    function inAir() {
        try {
            return typeof LocalPlayer.isInAir === "function" && LocalPlayer.isInAir() === true;
        } catch (_) {
            return false;
        }
    }
    function mounted() {
        for (const probe of [() => LocalPlayer.isMounted?.(), () => (typeof Races !== "undefined" ? Races.onBroom?.() : null)]) {
            try {
                if (probe() === true) return true;
            } catch (_) {
            }
        }
        return false;
    }
    function controlsLocked() {
        try {
            return Boolean(Game.areControlsLocked());
        } catch (_) {
            return false;
        }
    }

    // Le personnage bouge-t-il ? (positions des 600 dernières ms, relevées en continu)
    const trail = [];
    setInterval(() => {
        const position = pawnPosition();
        const now = Date.now();
        if (position) trail.push({ at: now, position });
        while (trail.length && now - trail[0].at > 600) trail.shift();
        const value = health();
        if (value !== null) {
            if (lastHealth !== null && value < lastHealth - 0.01) lastHurtAt = now;
            lastHealth = value;
        }
    }, 100);
    let lastHealth = null;
    let lastHurtAt = 0;
    function moving() {
        if (trail.length < 2) return false;
        return length(sub(trail[trail.length - 1].position, trail[0].position)) > 25;
    }

    // ---------------------------------------------------------------- collision
    function trace(start, end, options) {
        try {
            if (typeof World === "undefined" || !isNative(World) || typeof World.lineTrace !== "function") return null;
            return World.lineTrace(start, end, options) || null;
        } catch (_) {
            return null;
        }
    }
    // Les murs : le canal de la caméra du jeu (traverse les joueurs), puis les volumes qui bornent son mode photo
    function wallHit(start, end) {
        const hits = [trace(start, end, { channel: "camera" }), trace(start, end, { objectTypes: ["photoModeCapsule"] })].filter((hit) => hit && finiteVec(hit.location));
        if (!hits.length) return null;
        hits.sort((a, b) => Number(a.time ?? a.distance ?? 0) - Number(b.time ?? b.distance ?? 0));
        return hits[0];
    }
    function hitPoint(hit) {
        return finiteVec(hit.location) || finiteVec(hit.impactPoint);
    }
    function hitNormal(hit) {
        return normalize(finiteVec(hit.impactNormal) || finiteVec(hit.normal) || vec());
    }

    // Avance de from vers to sans traverser : s'arrête à margin du mur, puis glisse le long de lui
    function sweep(from, to, margin) {
        let position = from;
        let remaining = sub(to, from);
        for (let pass = 0; pass < 3; pass += 1) {
            const distance = length(remaining);
            if (distance < 0.01) break;
            const direction = scale(remaining, 1 / distance);
            const hit = wallHit(position, add(position, scale(direction, distance + margin * 4)));
            if (!hit) {
                position = add(position, remaining);
                break;
            }
            if (hit.startPenetrating === true) break;
            const point = hitPoint(hit);
            const normal = hitNormal(hit);
            // margin se compte perpendiculairement au mur : un mouvement en biais s'arrête plus tôt sur sa ligne
            const facing = length(normal) > 0 ? Math.max(0.25, -dot(direction, normal)) : 1;
            const travel = Math.max(0, length(sub(point, position)) - margin / facing);
            position = add(position, scale(direction, Math.min(distance, travel)));
            const left = scale(direction, Math.max(0, distance - travel));
            // Ce qui reste du mouvement, sans la part qui rentre dans le mur
            remaining = length(normal) > 0 ? sub(left, scale(normal, dot(left, normal))) : vec();
        }
        return position;
    }

    // Garde floor cm au-dessus du sol (et jamais dessous) : remonte si besoin, sans passer un plafond
    function keepAboveFloor(position, clearance) {
        const hit = wallHit(add(position, vec(0, 0, 2)), sub(position, vec(0, 0, clearance)));
        if (!hit || hit.startPenetrating === true) return position;
        const point = hitPoint(hit);
        const wanted = vec(position.x, position.y, point.z + clearance);
        if (wanted.z <= position.z) return position;
        return sweep(position, wanted, 2);
    }

    function insideSphere(position, center, radius) {
        const offset = sub(position, center);
        const distance = length(offset);
        return distance <= radius ? position : add(center, scale(offset, radius / distance));
    }

    // ---------------------------------------------------------------- caméra
    function cameraApi() {
        return typeof Camera !== "undefined" && isNative(Camera) && typeof Camera.activate === "function" ? Camera : null;
    }

    // Noms Unreal du flou de profondeur, gardés seulement si le client les connaît
    let dofSettingsCache = null;
    function dofSettingNames() {
        if (dofSettingsCache) return dofSettingsCache;
        const wanted = ["DepthOfFieldFocalDistance", "DepthOfFieldFstop"];
        let known = null;
        try {
            const list = typeof Camera.postProcessSettings === "function" ? Camera.postProcessSettings() : null;
            if (Array.isArray(list)) known = new Set(list.map((entry) => String(entry && typeof entry === "object" ? entry.name : entry)));
            else if (list && typeof list === "object") known = new Set(Object.keys(list));
        } catch (_) {
        }
        dofSettingsCache = known ? wanted.filter((name) => known.has(name)) : wanted;
        return dofSettingsCache;
    }

    let session = null;
    let exiting = null;
    let diagnosed = false;
    let lookDiagnosed = false;

    function readView(captured) {
        const posKey = finiteVec(captured.position) ? "position" : finiteVec(captured.location) ? "location" : null;
        const rotation = captured.rotation || {};
        const lens = captured.lens && typeof captured.lens === "object" ? captured.lens : {};
        return {
            posKey,
            position: posKey ? finiteVec(captured[posKey]) : null,
            yaw: Number(rotation.yaw) || 0,
            pitch: Number(rotation.pitch) || 0,
            roll: Number(rotation.roll) || 0,
            fov: Number.isFinite(Number(lens.fov)) ? Number(lens.fov) : 90,
            aperture: Number.isFinite(Number(lens.aperture)) ? Number(lens.aperture) : null,
            raw: captured,
        };
    }

    function pose(state) {
        return { [state.posKey]: { ...state.position }, rotation: { yaw: state.yaw, pitch: state.pitch, roll: state.roll } };
    }

    function physicalRefusal() {
        if (!cameraApi() || typeof Camera.capture !== "function") return "La caméra libre n'est pas disponible sur ce client.";
        if (exiting) return "Un instant…";
        if (controlsLocked()) return "Fermez d'abord le menu ouvert.";
        if (dead()) return "Impossible à terre.";
        const now = Date.now();
        if (settings && now - lastHurtAt < settings.combatSeconds * 1000) return `Vous sortez d'un combat : attendez ${Math.ceil((lastHurtAt + settings.combatSeconds * 1000 - now) / 1000)} s.`;
        if (mounted()) return "Descendez d'abord de votre monture ou de votre balai.";
        if (inAir()) return "Posez-vous d'abord.";
        if (moving()) return "Arrêtez-vous d'abord.";
        const position = pawnPosition();
        if (!position) return "Votre personnage n'est pas encore en jeu.";
        // Les pieds doivent toucher quelque chose (balai, saut, chute)
        if (!trace(position, sub(position, vec(0, 0, 250)), { channel: "camera" })) return "Posez-vous d'abord.";
        // Pas dans l'eau profonde
        if (trace(add(position, vec(0, 0, 60)), sub(position, vec(0, 0, 60)), { objectTypes: ["deepWater"] })) return "Sortez d'abord de l'eau.";
        return "";
    }

    function start(raw) {
        settings = normalizeSettings(raw);
        if (session) return;
        const refused = physicalRefusal();
        if (refused) {
            Events.emitServer("nsx-freecam:refused", JSON.stringify({ text: refused }));
            return;
        }
        let captured = null;
        try {
            captured = Camera.capture();
        } catch (_) {
            captured = null;
        }
        const initial = captured ? readView(captured) : null;
        const anchor = pawnPosition();
        if (!diagnosed && captured) {
            diagnosed = true;
            console.log(`[${RESOURCE}] Vue du jeu lue : ${Object.keys(captured).join(", ")} (objectif : ${captured.lens ? Object.keys(captured.lens).join(", ") : "aucun"})`);
        }
        if (!initial || !initial.posKey || !initial.position || !anchor) {
            Events.emitServer("nsx-freecam:refused", JSON.stringify({ text: "La caméra du jeu n'a pas pu être lue." }));
            return;
        }
        readKeys();
        const state = {
            startedAt: Date.now(),
            lastTick: 0,
            anchor,
            pawnStart: anchor,
            posKey: initial.posKey,
            // La caméra du jeu peut être hors du périmètre (très reculée) : elle y est ramenée sans traverser
            position: initial.position,
            yaw: initial.yaw,
            pitch: clamp(initial.pitch, -LOOK_PITCH_LIMIT, LOOK_PITCH_LIMIT),
            roll: 0,
            fov: initial.fov,
            baseFov: initial.fov,
            baseAperture: initial.aperture,
            velocity: vec(),
            apertureIndex: -1,
            lastFocus: 0,
            lastFocusAt: 0,
            dofMode: "",
            health: health(),
            // Contrôles déjà verrouillés à l'ouverture (relevé à la première image) : seul un nouveau verrou ferme
            lockBaseline: null,
            back: initial,
            timer: null,
            binds: [],
        };
        const radius = settings.radius * 100;
        state.position = sweep(anchor, insideSphere(initial.position, anchor, radius), settings.wallMargin * 100);
        try {
            LocalPlayer.stopPlayerInput();
        } catch (error) {
            console.warn(`[${RESOURCE}] stopPlayerInput : ${errorText(error)}`);
        }
        try {
            Camera.activate({ ...pose(state), lens: { fov: state.fov } }, { duration: 0.25, curve: "easeInOut" });
        } catch (error) {
            try {
                LocalPlayer.restorePlayerInput();
            } catch (_) {
            }
            console.warn(`[${RESOURCE}] Camera.activate : ${errorText(error)}`);
            Events.emitServer("nsx-freecam:refused", JSON.stringify({ text: "Le jeu a refusé la caméra libre." }));
            return;
        }
        session = state;
        try {
            Camera.getLookInput();
        } catch (_) {
        }
        hideInterface(true);
        bindSessionKeys(state);
        showView(true);
        // L'aide reste à l'écran (helpSeconds 0) ou s'efface d'elle-même ; H la cache et la remontre
        state.helpShown = true;
        toPage("fc-start", { ...helpPayload(), helpMs: Math.round(settings.helpSeconds * 1000) });
        state.timer = setInterval(tick, TICK_MS);
    }

    function normalizeSettings(raw) {
        const value = parse(raw);
        const number = (input, fallback) => (Number.isFinite(Number(input)) ? Number(input) : fallback);
        const fov = value.fov && typeof value.fov === "object" ? value.fov : {};
        const roll = value.roll && typeof value.roll === "object" ? value.roll : {};
        return {
            radius: clamp(number(value.radius, 8), 1, 30),
            maxMs: clamp(number(value.maxMs, 300000), 30000, 3600000),
            speed: clamp(number(value.speed, 2.5), 0.2, 20),
            boost: clamp(number(value.boost, 2.5), 1, 10),
            slow: clamp(number(value.slow, 0.3), 0.05, 1),
            wallMargin: clamp(number(value.wallMargin, 0.35), 0.1, 2),
            floorClearance: clamp(number(value.floorClearance, 0.3), 0.05, 3),
            fov: { min: number(fov.min, 20), max: number(fov.max, 110), step: number(fov.step, 5) },
            roll: { max: number(roll.max, 45), speed: number(roll.speed, 30) },
            apertures: (Array.isArray(value.apertures) ? value.apertures : [1.4, 2.8, 5.6]).map(Number).filter((n) => Number.isFinite(n) && n > 0),
            helpSeconds: clamp(number(value.helpSeconds, 0), 0, 30),
            leashMeters: clamp(number(value.leashMeters, 1.5), 0.3, 10),
            combatSeconds: clamp(number(value.combatSeconds, 15), 0, 600),
        };
    }

    // ---------------------------------------------------------------- touches de la séance
    function bindSessionKeys(state) {
        const on = (key, run) => {
            try {
                if (Key.bind(key, "down", run) !== false) state.binds.push([key, run]);
            } catch (_) {
            }
        };
        on("wheelup", () => zoom(-1));
        on("wheeldown", () => zoom(1));
        on("escape", () => exit("user"));
        // Touches d'action refusées par Keybinds : liées directement (jamais les deux, sinon chaque appui compte double)
        for (const id of ["reset", "blur", "help"]) {
            if (!definedIds.has(id)) on(keyCache[id], () => action(id));
        }
    }

    function unbindSessionKeys(state) {
        for (const [key, run] of state.binds.splice(0)) {
            try {
                Key.unbind(key, "down", run);
            } catch (_) {
            }
        }
    }

    let lastToggleAt = 0;
    function onToggleKey() {
        const now = Date.now();
        if (now - lastToggleAt < 300) return;
        lastToggleAt = now;
        if (session) exit("user");
        else if (!exiting && !controlsLocked()) Events.emitServer("nsx-freecam:request", "{}");
    }

    Events.on("keybindPressed", (id) => {
        const name = String(id || "");
        if (name === "freecam-toggle") onToggleKey();
        else if (session && /^freecam-(reset|blur|help)$/.test(name)) action(name.slice(8));
    });

    // Un appui reçu deux fois de suite, ou répété en gardant la touche, ne compte qu'une fois
    const lastActionAt = {};
    function action(id) {
        if (!session) return;
        const now = Date.now();
        const last = lastActionAt[id] || 0;
        lastActionAt[id] = now;
        if (now - last < 250) return;
        if (id === "reset") resetLens();
        else if (id === "blur") nextAperture();
        else if (id === "help") toggleHelp();
    }

    // Avec une aide qui s'efface d'elle-même, H la remontre toujours (elle ne peut pas être « encore là » sans le savoir)
    function toggleHelp() {
        const state = session;
        const show = settings.helpSeconds > 0 ? true : !state.helpShown;
        state.helpShown = show;
        if (show) toPage("fc-help", { ...helpPayload(), helpMs: Math.round(settings.helpSeconds * 1000) });
        else {
            toPage("fc-help-hide", {});
            caption(`Aide cachée : ${keyLabel(keyCache.help)} pour la revoir`);
        }
    }

    function zoom(direction) {
        const state = session;
        if (!state) return;
        state.fov = clamp(state.fov + direction * settings.fov.step, settings.fov.min, settings.fov.max);
        setLens({ fov: state.fov });
        caption(`Zoom ${Math.round(state.fov)}°`);
    }

    function setLens(lens) {
        try {
            Camera.setLens(lens);
            return true;
        } catch (_) {
            return false;
        }
    }

    function resetLens() {
        const state = session;
        state.fov = state.baseFov;
        state.roll = 0;
        setLens({ fov: state.fov });
        setAperture(state, -1);
        caption("Objectif réinitialisé");
    }

    function nextAperture() {
        const state = session;
        if (!settings.apertures.length) return;
        setAperture(state, state.apertureIndex + 1 >= settings.apertures.length ? -1 : state.apertureIndex + 1);
    }

    // Flou de profondeur : mise au point sur le personnage. Les réglages post-process Unreal d'abord (la caméra
    // laisse alors passer ceux des volumes), sinon l'ouverture de l'objectif seule.
    function setAperture(state, index) {
        state.apertureIndex = index;
        if (index < 0) {
            try {
                Camera.removePostProcess?.("nsx-freecam-dof");
            } catch (_) {
            }
            if (state.dofMode === "volume") setLens({ postProcessBlend: 1 });
            if (state.dofMode === "lens" && state.baseAperture !== null) setLens({ aperture: state.baseAperture });
            state.dofMode = "";
            if (captionText.startsWith("Flou")) caption("Sans flou");
            return;
        }
        const fstop = settings.apertures[index];
        state.lastFocus = 0;
        if (applyFocus(state, fstop, true)) {
            if (state.dofMode !== "volume") setLens({ postProcessBlend: 0 });
            state.dofMode = "volume";
        } else {
            setLens({ aperture: fstop });
            state.dofMode = "lens";
        }
        caption(`Flou : f/${fstop}`);
    }

    function applyFocus(state, fstop, create) {
        const names = dofSettingNames();
        if (names.length < 2) return false;
        const pawn = pawnPosition() || state.anchor;
        const focus = Math.max(30, length(sub(add(pawn, vec(0, 0, FOCUS_RAISE_CM)), state.position)));
        const layerSettings = { DepthOfFieldFocalDistance: focus, DepthOfFieldFstop: fstop };
        try {
            if (create || typeof Camera.updatePostProcess !== "function") Camera.setPostProcess("nsx-freecam-dof", { settings: layerSettings, weight: 1, priority: 20 });
            else Camera.updatePostProcess("nsx-freecam-dof", { settings: layerSettings });
            state.lastFocus = focus;
            state.lastFocusAt = Date.now();
            return true;
        } catch (error) {
            if (create) console.warn(`[${RESOURCE}] Flou de profondeur par post-process refusé : ${errorText(error)}`);
            return false;
        }
    }

    // ---------------------------------------------------------------- image par image
    function tick() {
        const state = session;
        if (!state) return;
        try {
            const now = Date.now();
            const dt = state.lastTick ? Math.min(0.05, (now - state.lastTick) / 1000) : TICK_MS / 1000;
            state.lastTick = now;

            // Sorties automatiques
            if (now - state.startedAt > settings.maxMs) return exit("timeout");
            if (dead()) return exit("death");
            const value = health();
            if (value !== null && state.health !== null && value < state.health - 0.01) return exit("damage");
            if (value !== null) state.health = Math.max(state.health ?? value, value);
            const pawn = pawnPosition();
            if (pawn && length(sub(pawn, state.pawnStart)) > settings.leashMeters * 100) return exit("moved");
            const locked = controlsLocked();
            if (state.lockBaseline === null) state.lockBaseline = locked;
            else if (locked && !state.lockBaseline) return exit("locked");
            else if (!locked) state.lockBaseline = false;

            // Regard
            let look = null;
            try {
                look = Camera.getLookInput();
            } catch (_) {
                look = null;
            }
            if (look && !lookDiagnosed && typeof look === "object") {
                lookDiagnosed = true;
                console.log(`[${RESOURCE}] Souris lue : ${Object.keys(look).join(", ")}`);
            }
            if (look) {
                const yaw = Number(look.yaw ?? look.x ?? 0);
                const pitch = Number(look.pitch ?? look.y ?? 0);
                if (Number.isFinite(yaw)) state.yaw = (state.yaw + yaw + 360) % 360;
                if (Number.isFinite(pitch)) state.pitch = clamp(state.pitch + pitch, -LOOK_PITCH_LIMIT, LOOK_PITCH_LIMIT);
            }
            if (held("rollLeft")) state.roll = clamp(state.roll - settings.roll.speed * dt, -settings.roll.max, settings.roll.max);
            if (held("rollRight")) state.roll = clamp(state.roll + settings.roll.speed * dt, -settings.roll.max, settings.roll.max);

            // Déplacement : dans l'axe du regard, Monter et Descendre à la verticale
            const yawRad = (state.yaw * Math.PI) / 180;
            const pitchRad = (state.pitch * Math.PI) / 180;
            const forward = vec(Math.cos(pitchRad) * Math.cos(yawRad), Math.cos(pitchRad) * Math.sin(yawRad), Math.sin(pitchRad));
            const right = vec(-Math.sin(yawRad), Math.cos(yawRad), 0);
            let wish = vec();
            if (held("forward")) wish = add(wish, forward);
            if (held("back")) wish = sub(wish, forward);
            if (held("right")) wish = add(wish, right);
            if (held("left")) wish = sub(wish, right);
            if (held("up")) wish = add(wish, vec(0, 0, 1));
            if (held("down")) wish = sub(wish, vec(0, 0, 1));
            const factor = held("slow") ? settings.slow : held("boost") ? settings.boost : 1;
            const target = scale(normalize(wish), settings.speed * 100 * factor);
            // Départ et arrêt en douceur
            state.velocity = add(state.velocity, scale(sub(target, state.velocity), 1 - Math.exp(-dt * 7)));

            // Bord du périmètre : la partie du mouvement qui s'éloigne ralentit sur le dernier quart
            const radius = settings.radius * 100;
            const offset = sub(state.position, state.anchor);
            const distance = length(offset);
            if (distance > radius * 0.75) {
                const outward = scale(offset, 1 / distance);
                const away = dot(state.velocity, outward);
                if (away > 0) {
                    const room = clamp((radius - distance) / (radius * 0.25), 0, 1);
                    state.velocity = sub(state.velocity, scale(outward, away * (1 - room)));
                }
            }

            const step = scale(state.velocity, dt);
            if (length(step) > 0.05) {
                const wanted = insideSphere(add(state.position, step), state.anchor, radius);
                const moved = sweep(state.position, wanted, settings.wallMargin * 100);
                state.position = keepAboveFloor(moved, settings.floorClearance * 100);
            }

            Camera.setPose(pose(state));

            // Mise au point qui suit le personnage
            if (state.dofMode === "volume" && now - state.lastFocusAt > 120) {
                const focus = length(sub(add(pawn || state.anchor, vec(0, 0, FOCUS_RAISE_CM)), state.position));
                if (Math.abs(focus - state.lastFocus) > Math.max(5, state.lastFocus * 0.03)) applyFocus(state, settings.apertures[state.apertureIndex], false);
            }
        } catch (error) {
            console.error(`[${RESOURCE}] Image de la caméra libre en échec : ${errorText(error)}`);
            exit("error");
        }
    }

    // ---------------------------------------------------------------- sortie
    // Retour en douceur vers la vue du joueur (animateTo), puis la caméra du jeu reprend
    function exit(reason) {
        const state = session;
        if (!state) return;
        session = null;
        if (state.timer) clearInterval(state.timer);
        unbindSessionKeys(state);
        toPage("fc-stop", {});
        try {
            Camera.removeAllPostProcess?.();
        } catch (_) {
        }
        const instant = reason === "damage" || reason === "death" || reason === "error" || reason === "unload";
        let glide = 0;
        if (!instant && typeof Camera.animateTo === "function") {
            try {
                const target = state.back;
                if (target && target.position) {
                    Camera.animateTo({ [state.posKey]: target.position, rotation: { yaw: target.yaw, pitch: target.pitch, roll: target.roll }, lens: { fov: target.fov } }, { duration: 0.45, easing: "easeInOut" });
                    glide = 450;
                }
            } catch (_) {
                glide = 0;
            }
        }
        const finish = () => {
            exiting = null;
            try {
                Camera.restore();
            } catch (error) {
                console.warn(`[${RESOURCE}] Camera.restore : ${errorText(error)}`);
            }
            try {
                LocalPlayer.restorePlayerInput();
            } catch (_) {
            }
            hideInterface(false);
            showView(false);
            if (reason !== "unload") Events.emitServer("nsx-freecam:stopped", JSON.stringify({ reason }));
        };
        if (glide > 0) exiting = setTimeout(finish, glide);
        else finish();
    }

    Events.on("nsx-freecam:start", (raw) => start(raw));
    Events.on("nsx-freecam:stop", (raw) => {
        const reason = String(parse(raw).reason || "user");
        if (session) exit(reason);
        else if (!exiting) Events.emitServer("nsx-freecam:stopped", JSON.stringify({ reason }));
    });
    Events.on("nsx-freecam:settings", (raw) => {
        const key = String(parse(raw).key ?? toggleKey).trim().toLowerCase();
        if (key !== toggleKey) {
            toggleKey = key;
            defineKeys();
        }
    });

    try {
        Exports.register("isActive", () => Boolean(session));
    } catch (_) {
    }

    Events.on("resourceStop", (name) => {
        if (name && name !== RESOURCE) return;
        if (exiting) {
            clearTimeout(exiting);
            exiting = null;
            try {
                Camera.restore();
                LocalPlayer.restorePlayerInput();
            } catch (_) {
            }
            hideInterface(false);
        }
        exit("unload");
        // La ressource s'arrête : le menu pause est rendu tout de suite (le délai ne tournerait plus)
        if (pauseTimer) clearTimeout(pauseTimer);
        pauseTimer = null;
        if (pauseHeld) {
            try {
                Game.setPauseMenuEnabled(true);
            } catch (_) {
            }
            pauseHeld = false;
        }
        if (toggleFallback) {
            try {
                Key.unbind(toggleFallback, "down", onToggleKey);
            } catch (_) {
            }
        }
        if (view >= 0) {
            try {
                Web.destroyView(view);
            } catch (_) {
            }
        }
        view = -1;
    });

    defineKeys();
    ensureView();
    Events.emitServer("nsx-freecam:ready", "{}");
})();
