/*:
 * @target MZ
 * @plugindesc No-key TTS using local voice clips with per-speaker distinct playback.
 * @author Copilot
 *
 * @param Enabled
 * @text Enabled
 * @type boolean
 * @default true

 * @param Mode
 * @text TTS Mode
 * @type select
 * @option Audio Pack (no key)
 * @value audiopack
 * @option Web Speech Fallback
 * @value webspeech
 * @default audiopack
 *
 * @param TargetSpeakers
 * @text Target Speakers
 * @type string
 * @default *
 *
 * @param AudioPackFolder
 * @text Audio Pack Folder
 * @type string
 * @default audio/tts
 *
 * @param FallbackLanceVoice
 * @text Fallback Lance Voice Name
 * @type string
 * @default David
 *
 * @param FallbackRusoVoice
 * @text Fallback Ruso Voice Name
 * @type string
 * @default Mark
 *
 * @param Lang
 * @text Language
 * @type string
 * @default en-US
 *
 * @param Rate
 * @text Rate
 * @type number
 * @decimals 2
 * @min 0.1
 * @max 10
 * @default 1
 *
 * @param Pitch
 * @text Pitch
 * @type number
 * @decimals 2
 * @min 0
 * @max 2
 * @default 1
 *
 * @param Volume
 * @text Volume
 * @type number
 * @decimals 2
 * @min 0
 * @max 1
 * @default 1
 *
 * @help
 * Mode "audiopack" plays local audio clips from Audio Pack Folder.
 * Mode "webspeech" uses browser speech synthesis fallback.
 *
 * TargetSpeakers:
 * - "*" = speak all speakers
 * - "Lance,Ruso,Blake" = only those names
 *
 * Audio pack layout expected by this plugin:
 *   audio/tts/<SpeakerNameSanitized>/<lineId>.mp3
 *
 * lineId is generated from the dialogue text by the helper generator script.
 * The included generator uses edge-tts (no API key) to create natural voices.
 */

(() => {
    "use strict";

    const pluginName = "LanceRusoTTS";
    const params = PluginManager.parameters(pluginName);

    const enabled = String(params.Enabled || "true").toLowerCase() === "true";
    const mode = String(params.Mode || "audiopack").trim().toLowerCase();
    const targets = String(params.TargetSpeakers || "Lance,Ruso,Blake")
        .split(",")
        .map(s => s.trim().toLowerCase())
        .filter(Boolean);
    const targetAll = targets.includes("*");

    const settings = {
        mode,
        audioPackFolder: String(params.AudioPackFolder || "audio/tts").trim().replace(/\\/g, "/").replace(/\/$/, ""),
        lang: String(params.Lang || "en-US"),
        rate: Number(params.Rate || 1),
        pitch: Number(params.Pitch || 1),
        volume: Number(params.Volume || 1),
        fallbackVoiceBySpeaker: {
            lance: String(params.FallbackLanceVoice || "").trim(),
            ruso: String(params.FallbackRusoVoice || "").trim()
        }
    };

    const speakerTuning = {
        lance: { rate: 1.04, pitch: 1.1 },
        ruso: { rate: 0.94, pitch: 0.9 }
    };

    const preferredVoiceTokens = {
        lance: ["guy", "davis", "ryan", "mark", "christopher", "male"],
        ruso: ["david", "james", "matthew", "george", "michael", "male"]
    };

    const voiceCacheBySpeaker = {
        lance: null,
        ruso: null
    };
    let currentAudio = null;

    function hashString(input) {
        let hash = 0;
        const str = String(input || "");
        for (let i = 0; i < str.length; i++) {
            hash = ((hash << 5) - hash) + str.charCodeAt(i);
            hash |= 0;
        }
        return Math.abs(hash);
    }

    function normalizeLineText(text) {
        return String(text || "").replace(/\s+/g, " ").trim();
    }

    function speakerFolderName(speaker) {
        return String(speaker || "Unknown").trim().replace(/[^A-Za-z0-9_-]/g, "_");
    }

    function lineIdForText(text) {
        return String(hashString(normalizeLineText(text))).toLowerCase();
    }

    function buildAudioPackPath(speaker, text) {
        const folder = speakerFolderName(speaker);
        const lineId = lineIdForText(text);
        return `${settings.audioPackFolder}/${folder}/${lineId}.mp3`;
    }

    function stripRmmzCodes(text) {
        return String(text || "")
            .replace(/\\\\[A-Z]+\[[^\]]*\]/gi, "")
            .replace(/\\\\[A-Z]+/gi, "")
            .replace(/\s+/g, " ")
            .trim();
    }

    function scoreVoiceForSpeaker(voice, speakerLower) {
        const tokens = preferredVoiceTokens[speakerLower] || [];
        const name = String(voice.name || "").toLowerCase();
        const lang = String(voice.lang || "").toLowerCase();
        let score = 0;

        if (lang.startsWith(settings.lang.toLowerCase())) score += 3;
        if (lang.startsWith("en")) score += 1;

        for (const token of tokens) {
            if (name.includes(token)) score += 2;
        }

        if (name.includes("neural") || name.includes("natural") || name.includes("online")) {
            score += 1;
        }

        return score;
    }

    function pickVoice(speakerLower) {
        const requested = settings.fallbackVoiceBySpeaker[speakerLower] || "";
        const synth = window.speechSynthesis;
        if (!synth) return null;

        const voices = synth.getVoices();
        if (!voices || voices.length === 0) return null;

        const cached = voiceCacheBySpeaker[speakerLower];
        if (cached) {
            const cachedVoice = voices.find(v => v.name === cached.name && v.lang === cached.lang);
            if (cachedVoice) return cachedVoice;
        }

        if (requested) {
            const exact = voices.find(v => v.name.toLowerCase() === requested.toLowerCase());
            if (exact) {
                voiceCacheBySpeaker[speakerLower] = { name: exact.name, lang: exact.lang };
                return exact;
            }
            const partial = voices.find(v => v.name.toLowerCase().includes(requested.toLowerCase()));
            if (partial) {
                voiceCacheBySpeaker[speakerLower] = { name: partial.name, lang: partial.lang };
                return partial;
            }
        }

        const otherSpeaker = speakerLower === "lance" ? "ruso" : "lance";
        const otherCached = voiceCacheBySpeaker[otherSpeaker];

        const scored = voices
            .map(v => ({ voice: v, score: scoreVoiceForSpeaker(v, speakerLower) }))
            .sort((a, b) => b.score - a.score);

        let chosen = scored.length ? scored[0].voice : null;
        if (otherCached && scored.length > 1) {
            const different = scored.find(s => !(s.voice.name === otherCached.name && s.voice.lang === otherCached.lang));
            if (different) chosen = different.voice;
        }

        if (!chosen) {
            chosen = voices.find(v => (v.lang || "").toLowerCase().startsWith(settings.lang.toLowerCase())) || voices[0] || null;
        }

        if (chosen) {
            voiceCacheBySpeaker[speakerLower] = { name: chosen.name, lang: chosen.lang };
        }

        return chosen;
    }

    function stopCurrentAudio() {
        if (currentAudio) {
            currentAudio.pause();
            currentAudio.src = "";
            currentAudio = null;
        }
    }

    async function playAudioPack(speaker, text) {
        const relPath = buildAudioPackPath(speaker, text);
        const url = encodeURI(relPath);
        stopCurrentAudio();
        const audio = new Audio();
        audio.src = url;
        audio.preload = "auto";
        audio.playbackRate = settings.rate;
        audio.volume = settings.volume;
        audio.onended = () => { if (currentAudio === audio) currentAudio = null; };
        audio.onerror = () => {
            if (currentAudio === audio) currentAudio = null;
        };

        currentAudio = audio;
        try {
            await audio.play();
            return true;
        } catch (_e) {
            return false;
        }
    }

    function speak(speaker, text) {
        if (!enabled || !window.speechSynthesis || typeof window.SpeechSynthesisUtterance !== "function") {
            return;
        }
        const cleaned = stripRmmzCodes(text);
        if (!cleaned) return;

        const utterance = new SpeechSynthesisUtterance(cleaned);
        utterance.lang = settings.lang;
        const speakerLower = speaker.toLowerCase();
        const tuning = speakerTuning[speakerLower] || { rate: 1, pitch: 1 };
        utterance.rate = settings.rate * tuning.rate;
        utterance.pitch = settings.pitch * tuning.pitch;
        utterance.volume = settings.volume;

        const voice = pickVoice(speakerLower);
        if (voice) utterance.voice = voice;

        window.speechSynthesis.cancel();
        window.speechSynthesis.speak(utterance);
    }

    async function speakForMessage(speaker, text) {
        const cleaned = stripRmmzCodes(text);
        if (!cleaned) return;

        if (settings.mode === "audiopack") {
            try {
                const ok = await playAudioPack(speaker, cleaned);
                if (ok) return;
            } catch (_e) {
                // Fall back to local speech if clip is missing or fails.
            }
        }

        speak(speaker, cleaned);
    }

    const _startMessage = Window_Message.prototype.startMessage;
    Window_Message.prototype.startMessage = function() {
        _startMessage.call(this);

        const speaker = String($gameMessage.speakerName() || "").trim();
        if (!speaker) return;

        const speakerLower = speaker.toLowerCase();
        if (!targetAll && !targets.includes(speakerLower)) return;

        const allText = String($gameMessage.allText() || "");
        if (!allText.trim()) return;

        speakForMessage(speaker, allText);
    };

    const _terminateMessage = Window_Message.prototype.terminateMessage;
    Window_Message.prototype.terminateMessage = function() {
        _terminateMessage.call(this);
        if (enabled && window.speechSynthesis) {
            window.speechSynthesis.cancel();
        }
        stopCurrentAudio();
    };

    if (window.speechSynthesis && typeof window.speechSynthesis.getVoices === "function") {
        window.speechSynthesis.getVoices();
        window.speechSynthesis.onvoiceschanged = () => {
            window.speechSynthesis.getVoices();
        };
    }
})();
