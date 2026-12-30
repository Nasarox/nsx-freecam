"use strict";
// nsx-freecam (serveur)
// /freecam (ou la touche réglée dans Options > Contrôles) : une caméra libre autour du personnage, pour les captures.
// Le serveur décide qui peut l'ouvrir (personnage choisi, pas à terre, pas en duel, pas blessé récemment, délai
// entre deux usages) et la referme au moindre souci : blessure, mort, téléportation, durée maximale.
// Le client tient la caméra elle-même : périmètre, murs, sol, zoom, flou.

const fs = require("node:fs");
const path = require("node:path");

const RESOURCE = "nsx-freecam";
const CONFIG_PATH = path.resolve("data", "nsx-freecam.json");

const DEFAULTS = {
    // Commandes du chat (sans « / »)
    commands: ["freecam", "camlibre"],
    // Touche par défaut (nom Key.bind) : réglable par chaque joueur dans Options > Contrôles > Caméra libre
    key: "f6",
    // Rayon du périmètre autour du personnage, en mètres
    radius: 8,
    // Durée maximale d'une séance, en minutes
    maxMinutes: 5,
    // Délai entre deux séances, en secondes (compté à la sortie)
    cooldownSeconds: 10,
    // Refusée si le personnage a été blessé depuis moins de combatSeconds
    combatSeconds: 15,
    // Déplacement, en mètres par seconde ; boost (Maj) et lent (Alt) le multiplient
    speed: 2.5,
    boost: 2.5,
    slow: 0.3,
    // Distance gardée avec les murs et le sol, en mètres
    wallMargin: 0.35,
    floorClearance: 0.3,
    // Champ de vision (molette) : bornes et pas, en degrés
    fov: { min: 20, max: 110, step: 5 },
    // Inclinaison de l'image : maximum en degrés, vitesse en degrés par seconde
    roll: { max: 45, speed: 30 },
    // Flou de profondeur : ouvertures proposées (f/), la première touche passe à la suivante, puis « sans flou »
    apertures: [1.4, 2.8, 5.6],
    // Aide des touches en bas de l'écran : 0 la laisse affichée (la touche d'aide la cache et la remontre),
    // sinon elle s'efface au bout de helpSeconds secondes
    helpSeconds: 0,
    // Le personnage peut s'éloigner de son point de départ de cette distance (bousculé, glissade) avant la fermeture, en mètres
    leashMeters: 1.5,
};

function loadConfig() {
    let file = {};
    try {
        if (fs.existsSync(CONFIG_PATH)) file = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) || {};
    } catch (error) {
        console.warn(`[${RESOURCE}] ${CONFIG_PATH} illisible, valeurs par défaut utilisées : ${error.message}`);
    }
    const config = { ...DEFAULTS, ...(file && typeof file === "object" ? file : {}) };
    const num = (value, min, max, fallback) => {
        const number = Number(value);
        return Number.isFinite(number) ? Math.max(min, Math.min(max, number)) : fallback;
    };
    const commandName = (value) => String(value || "").trim().toLowerCase().replace(/^\//, "");
    config.commands = (Array.isArray(config.commands) ? config.commands : DEFAULTS.commands).map(commandName).filter((name) => /^[a-z][a-z0-9_-]{0,31}$/.test(name)).slice(0, 6);
    config.key = String(config.key ?? DEFAULTS.key).trim().toLowerCase();
    config.radius = num(config.radius, 1, 30, DEFAULTS.radius);
    config.maxMinutes = num(config.maxMinutes, 0.5, 60, DEFAULTS.maxMinutes);
    config.cooldownSeconds = num(config.cooldownSeconds, 0, 600, DEFAULTS.cooldownSeconds);
    config.combatSeconds = num(config.combatSeconds, 0, 600, DEFAULTS.combatSeconds);
    config.speed = num(config.speed, 0.2, 20, DEFAULTS.speed);
    config.boost = num(config.boost, 1, 10, DEFAULTS.boost);
    config.slow = num(config.slow, 0.05, 1, DEFAULTS.slow);
    config.wallMargin = num(config.wallMargin, 0.1, 2, DEFAULTS.wallMargin);
    config.floorClearance = num(config.floorClearance, 0.05, 3, DEFAULTS.floorClearance);
    const fov = config.fov && typeof config.fov === "object" ? config.fov : {};
    const fovMin = num(fov.min, 5, 170, DEFAULTS.fov.min);
    config.fov = { min: fovMin, max: Math.max(fovMin, num(fov.max, 5, 170, DEFAULTS.fov.max)), step: num(fov.step, 1, 30, DEFAULTS.fov.step) };
    const roll = config.roll && typeof config.roll === "object" ? config.roll : {};
    config.roll = { max: num(roll.max, 0, 180, DEFAULTS.roll.max), speed: num(roll.speed, 1, 360, DEFAULTS.roll.speed) };
    config.apertures = (Array.isArray(config.apertures) ? config.apertures : DEFAULTS.apertures).map(Number).filter((value) => Number.isFinite(value) && value >= 0.5 && value <= 32).slice(0, 6);
    config.helpSeconds = num(config.helpSeconds, 0, 30, DEFAULTS.helpSeconds);
    config.leashMeters = num(config.leashMeters, 0.3, 10, DEFAULTS.leashMeters);
    return config;
}

const config = loadConfig();

// ---------------------------------------------------------------- imports (gardés en cache : chaque Imports.get écrit dans le log)
const importCache = new Map();
function lib(name) {
    if (importCache.has(name)) return importCache.get(name);
    let value = null;
    try {
        value = Imports.get(name) || null;
    } catch (_) {
    }
    if (value) importCache.set(name, value);
    return value;
}
const Core = () => lib("hmp-core");
const Ui = () => lib("hmp-ui");
const Activities = () => lib("hmp-activities");

function notify(player, description, tone = "inform", duration) {
    try {
        const ui = Ui();
        if (ui && typeof ui.notify === "function") {
            ui.notify(player, { title: "Caméra libre", description: String(description), tone, duration: duration || (tone === "error" || tone === "warning" ? 5000 : 3500) });
            return;
        }
    } catch (_) {
    }
    try {
        player.sendChat?.(`[Caméra libre] ${description}`);
    } catch (_) {
    }
}

function send(player, event, payload) {
    try {
        player.emit(event, JSON.stringify(payload || {}));
    } catch (_) {
    }
}

function decode(raw) {
    if (raw && typeof raw === "object") return raw;
    try {
        return JSON.parse(String(raw || "{}")) || {};
    } catch (_) {
        return {};
    }
}

function characterOf(player) {
    try {
        const core = Core();
        const active = core && core.characters && typeof core.characters.active === "function" ? core.characters.active(player) : null;
        if (active && active.id) return active;
        const session = core && core.sessions ? core.sessions.get(player) : null;
        return session && session.character && session.character.id ? session.character : null;
    } catch (_) {
        return null;
    }
}

function isDead(player) {
    try {
        return typeof player.isDead === "function" && player.isDead() === true;
    } catch (_) {
        return false;
    }
}

// Duel en cours (hmp-duels passe par hmp-activities : une séance « duel:… » prête ou en cours)
function inDuel(player) {
    try {
        const activities = Activities();
        const list = activities && activities.sessions && typeof activities.sessions.forPlayer === "function" ? activities.sessions.forPlayer(player) : [];
        return (Array.isArray(list) ? list : []).some((session) => /^duel/i.test(String(session.activityId || "")) && (session.state === "ready" || session.state === "running"));
    } catch (_) {
        return false;
    }
}

// ---------------------------------------------------------------- état
const active = new Map(); // playerId -> { startedAt, timer, starting }
const lastHurt = new Map(); // playerId -> Date.now()
const cooldownUntil = new Map(); // playerId -> Date.now()

const STOP_TEXTS = {
    damage: "Vous avez été blessé : retour à votre personnage.",
    death: "Retour à votre personnage.",
    moved: "Votre personnage a bougé : retour à lui.",
    teleport: "Vous avez été déplacé : retour à votre personnage.",
    timeout: "Durée maximale atteinte : retour à votre personnage.",
    staff: "Le staff a refermé votre caméra libre.",
    locked: "Un écran du jeu s'est ouvert : retour à votre personnage.",
};

function refusal(player) {
    if (!characterOf(player)) return "Choisissez d'abord un personnage.";
    if (isDead(player)) return "Impossible à terre.";
    if (inDuel(player)) return "Impossible pendant un duel.";
    const hurt = lastHurt.get(player.id) || 0;
    const calm = hurt + config.combatSeconds * 1000 - Date.now();
    if (calm > 0) return `Vous sortez d'un combat : attendez ${Math.ceil(calm / 1000)} s.`;
    const wait = (cooldownUntil.get(player.id) || 0) - Date.now();
    if (wait > 0) return `Patientez encore ${Math.ceil(wait / 1000)} s.`;
    return "";
}

function clientSettings() {
    return {
        radius: config.radius,
        maxMs: Math.round(config.maxMinutes * 60000),
        speed: config.speed,
        boost: config.boost,
        slow: config.slow,
        wallMargin: config.wallMargin,
        floorClearance: config.floorClearance,
        fov: config.fov,
        roll: config.roll,
        apertures: config.apertures,
        helpSeconds: config.helpSeconds,
        leashMeters: config.leashMeters,
        combatSeconds: config.combatSeconds,
    };
}

function start(player) {
    const reason = refusal(player);
    if (reason) {
        notify(player, reason, "warning");
        return false;
    }
    const previous = active.get(player.id);
    if (previous && previous.timer) clearTimeout(previous.timer);
    const state = { startedAt: Date.now(), timer: null };
    // Filet du serveur : la séance se referme même si le client ne répond plus (un peu après sa propre limite)
    state.timer = setTimeout(() => stop(player, "timeout"), config.maxMinutes * 60000 + 3000);
    active.set(player.id, state);
    send(player, "nsx-freecam:start", clientSettings());
    return true;
}

// Fermeture demandée par le serveur : le client répond par nsx-freecam:stopped (qui affiche la raison)
function stop(player, reason = "staff") {
    if (!player || !active.has(player.id)) return false;
    send(player, "nsx-freecam:stop", { reason });
    // Sans réponse du client, l'état est quand même libéré
    const state = active.get(player.id);
    if (state && state.timer) clearTimeout(state.timer);
    state.timer = setTimeout(() => finish(player, reason, true), 4000);
    return true;
}

function finish(player, reason, silent = false) {
    const state = active.get(player.id);
    if (!state) return;
    if (state.timer) clearTimeout(state.timer);
    active.delete(player.id);
    if (config.cooldownSeconds > 0) cooldownUntil.set(player.id, Date.now() + config.cooldownSeconds * 1000);
    if (!silent && STOP_TEXTS[reason]) notify(player, STOP_TEXTS[reason], reason === "damage" || reason === "timeout" ? "warning" : "inform");
}

// ---------------------------------------------------------------- événements
Events.on("chatCommand", (player, _message, command) => {
    if (!player || !config.commands.includes(String(command || "").toLowerCase().replace(/^\//, ""))) return;
    if (active.has(player.id)) send(player, "nsx-freecam:stop", { reason: "user" });
    else start(player);
});

// Touche du client : ouvrir (le serveur vérifie) ; la fermeture par touche se fait côté client
Events.onClient("nsx-freecam:request", (player) => {
    if (!player) return;
    if (active.has(player.id)) send(player, "nsx-freecam:stop", { reason: "user" });
    else start(player);
});

// Le client a refusé d'ouvrir (personnage en l'air, dans l'eau, en mouvement…)
Events.onClient("nsx-freecam:refused", (player, raw) => {
    if (!player) return;
    const state = active.get(player.id);
    if (state && state.timer) clearTimeout(state.timer);
    active.delete(player.id);
    const text = String(decode(raw).text || "").slice(0, 160);
    if (text) notify(player, text, "warning");
});

Events.onClient("nsx-freecam:stopped", (player, raw) => {
    if (!player) return;
    finish(player, String(decode(raw).reason || "user"));
});

Events.onClient("nsx-freecam:ready", (player) => {
    if (!player) return;
    send(player, "nsx-freecam:settings", { key: config.key });
    // Ressource relancée pendant une séance : le client est revenu à zéro
    const state = active.get(player.id);
    if (state && state.timer) clearTimeout(state.timer);
    active.delete(player.id);
});

const hurt = (player) => {
    if (!player) return;
    lastHurt.set(player.id, Date.now());
    if (active.has(player.id)) stop(player, "damage");
};
Events.on("playerDamaged", hurt);
Events.on("playerDowned", (player) => {
    if (player && active.has(player.id)) stop(player, "death");
});
Events.on("playerDied", (player) => {
    if (player && active.has(player.id)) stop(player, "death");
});
Events.on("playerTeleportComplete", (player) => {
    if (player && active.has(player.id)) stop(player, "teleport");
});

Events.on("playerDisconnect", (player) => {
    if (!player) return;
    const state = active.get(player.id);
    if (state && state.timer) clearTimeout(state.timer);
    active.delete(player.id);
    lastHurt.delete(player.id);
    cooldownUntil.delete(player.id);
});

Events.on("resourceStop", (name) => {
    if (name && name !== RESOURCE) return;
    for (const state of active.values()) if (state.timer) clearTimeout(state.timer);
    active.clear();
});

// ---------------------------------------------------------------- exports
Exports.register("isActive", (player) => Boolean(player) && active.has(typeof player === "number" ? player : player.id));
Exports.register("stop", (player, reason) => stop(typeof player === "number" ? PlayerManager.getById(player) : player, reason || "staff"));

console.log(`[${RESOURCE}] Prêt : /${config.commands[0] || "freecam"}, périmètre ${config.radius} m, ${config.maxMinutes} min au plus.`);
