/* somedaytalks 쉐도잉 — core logic + browser UI (OS TTS only · speechSynthesis · 0KB audio, no dependencies)
 *
 * Core (text splitter, voice picker, shadowing engine) is exported as
 * `ShadowingCore` and via module.exports so it can be smoke-tested in QuickJS/Node.
 */
(function (global) {
  "use strict";

  /* ============================================================
   * 1. Text utilities
   * ============================================================ */

  var ABBREVIATIONS = {
    "mr": 1, "mrs": 1, "ms": 1, "dr": 1, "prof": 1, "sr": 1, "jr": 1, "st": 1, "vs": 1, "etc": 1,
    "e.g": 1, "i.e": 1, "u.s": 1, "u.k": 1, "a.m": 1, "p.m": 1, "no": 1, "vol": 1, "fig": 1, "approx": 1,
    "dept": 1, "est": 1, "inc": 1, "ltd": 1, "co": 1, "corp": 1, "mt": 1, "ft": 1, "rev": 1, "gen": 1,
    "gov": 1, "sen": 1, "rep": 1, "capt": 1, "col": 1, "sgt": 1, "lt": 1, "ph.d": 1,
    "jan": 1, "feb": 1, "mar": 1, "apr": 1, "jun": 1, "jul": 1, "aug": 1, "sep": 1, "sept": 1, "oct": 1, "nov": 1, "dec": 1
  };

  function normalizeSpace(text) {
    return String(text == null ? "" : text)
      .replace(/\u00a0/g, " ")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+/g, " ");
  }

  function splitSentences(paragraph) {
    var text = normalizeSpace(paragraph).replace(/\n+/g, " ").trim();
    if (!text) return [];
    var out = [];
    var start = 0;
    var len = text.length;
    for (var i = 0; i < len; i++) {
      var ch = text.charAt(i);
      if (ch !== "." && ch !== "!" && ch !== "?") continue;
      var j = i;
      while (j + 1 < len && /[.!?]/.test(text.charAt(j + 1))) j++;
      var end = j + 1;
      while (end < len && /["'\u2019\u201d)\]]/.test(text.charAt(end))) end++;
      if (end < len && !/\s/.test(text.charAt(end))) { i = j; continue; }
      if (text.charAt(j) === ".") {
        var before = text.slice(start, i);
        var m = before.match(/([A-Za-z0-9.]+)$/);
        var token = m ? m[1].toLowerCase().replace(/\.+$/, "") : "";
        if (token && ABBREVIATIONS[token]) { i = j; continue; }
        if (token && /^[a-z]$/.test(token)) { i = j; continue; }
        if (token && /^[0-9]+$/.test(token)) { i = j; continue; }
      }
      var k = end;
      while (k < len && /\s/.test(text.charAt(k))) k++;
      if (k < len) {
        var next = text.charAt(k);
        if (!/[A-Z0-9"\u201c'\u2018(\[]/.test(next)) { i = j; continue; }
      }
      var sentence = text.slice(start, end).trim();
      if (sentence) out.push(sentence);
      start = k;
      i = k - 1;
    }
    var tail = text.slice(start).trim();
    if (tail) out.push(tail);
    return out;
  }

  function parsePlainText(input) {
    var raw = normalizeSpace(input);
    var blocks = [];
    var para = [];
    var flush = function () {
      if (para.length) {
        blocks.push({ type: "p", text: para.join(" ").replace(/\s+/g, " ").trim() });
        para = [];
      }
    };
    var lines = raw.split("\n");
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) { flush(); continue; }
      var h = line.match(/^#{1,6}\s+(.+)$/);
      if (h) { flush(); blocks.push({ type: "h", text: h[1].trim() }); continue; }
      if (/^[-*_]{3,}$/.test(line)) { flush(); continue; }
      para.push(line);
    }
    flush();
    return blocks.filter(function (b) { return b.text; });
  }

  function getBlocks(article) {
    if (article && Array.isArray(article.blocks) && article.blocks.length) {
      return article.blocks.filter(function (b) { return b && typeof b.text === "string" && b.text.trim(); });
    }
    return parsePlainText(article && article.text ? article.text : "");
  }

  function buildSentenceList(article) {
    var blocks = getBlocks(article);
    var out = [];
    for (var bi = 0; bi < blocks.length; bi++) {
      var block = blocks[bi];
      var parts = splitSentences(block.text);
      for (var si = 0; si < parts.length; si++) {
        out.push({ text: parts[si], block: bi, type: block.type || "p", first: si === 0 });
      }
    }
    return out;
  }

  function wordCount(text) {
    var parts = String(text || "").trim().split(/\s+/);
    var n = 0;
    for (var i = 0; i < parts.length; i++) {
      if (/[A-Za-z0-9]/.test(parts[i])) n++;
    }
    return n;
  }

  function articleStats(article) {
    var list = buildSentenceList(article);
    var words = 0;
    for (var i = 0; i < list.length; i++) words += wordCount(list[i].text);
    return { sentences: list.length, words: words };
  }

  function articlePlainText(article) {
    return getBlocks(article).map(function (b) { return b.text; }).join("\n");
  }

  /* ============================================================
   * 2. Voice helpers
   * ============================================================ */

  function normalizeLang(lang) {
    return String(lang || "").toLowerCase().replace(/_/g, "-");
  }

  var NOVELTY_NAMES = [
    "bad news", "good news", "bahh", "bells", "boing", "bubbles", "cellos", "jester", "organ",
    "superstar", "trinoids", "whisper", "wobble", "zarvox", "albert", "fred", "junior", "kathy",
    "ralph", "eddy", "flo", "grandma", "grandpa", "reed", "rocko", "sandy", "shelley", "shelly"
  ];

  // iOS voice names look like "Allison", "Allison (Enhanced)" or "Allison (Premium)";
  // Chrome/Android uses "Google US English", Windows "Microsoft Aria Online (Natural)".
  // Order inside each accent list matters: an earlier name wins at equal quality.
  //   US: Allison > Samantha > Ava > Zoe ...      UK: Serena > Daniel > Stephanie > Kate ...
  var ACCENT_FAVORITES = {
    "en-US": ["allison", "samantha", "ava", "zoe", "joelle", "noelle", "nicky", "susan", "evan", "nathan", "tom", "aaron", "alex", "aria", "jenny", "guy", "andrew", "brian", "emma"],
    "en-GB": ["serena", "daniel", "stephanie", "kate", "oliver", "martha", "arthur", "libby", "sonya", "hazel", "ryan", "malcolm"]
  };

  function voiceNameHas(name, key) {
    if (name === key) return true;
    if (name.indexOf(key) !== 0) return false;
    var next = name.charAt(key.length);
    return next === " " || next === "(" || next === "-" || next === "_" || next === "·" || next === ",";
  }

  // Quality tier dominates: an iOS Enhanced/Premium (or Natural/Google) voice always beats
  // the compact built-in one. The accent favourite list only orders voices inside a tier,
  // so "Allison (Enhanced)" > "Samantha (Enhanced)" > "Ava (Enhanced)" and
  // "Serena (Enhanced)" > "Daniel (Enhanced)" > "Stephanie (Enhanced)" > "Kate (Enhanced)".
  function scoreVoice(voice, accent) {
    if (!voice) return -1000;
    var name = String(voice.name || "").toLowerCase();
    var score = 0;
    if (/premium/.test(name)) score += 220;
    else if (/enhanced/.test(name)) score += 180;
    if (/natural|neural/.test(name)) score += 90;
    if (/siri/.test(name)) score += 70;
    if (/google/.test(name)) score += 60;
    if (/online/.test(name)) score += 20;
    for (var n = 0; n < NOVELTY_NAMES.length; n++) {
      if (voiceNameHas(name, NOVELTY_NAMES[n])) { score -= 300; break; }
    }
    var fav = ACCENT_FAVORITES[accent] || [];
    for (var i = 0; i < fav.length; i++) {
      if (voiceNameHas(name, fav[i])) {
        score += 80 - Math.min(i * 3, 60);
        break;
      }
    }
    if (voice.default) score += 4;
    if (voice.localService) score += 2;
    return score;
  }

  function sortVoices(voices, accent) {
    return (voices || []).slice().sort(function (a, b) { return scoreVoice(b, accent) - scoreVoice(a, accent); });
  }

  function exactAccentVoices(voices, accent) {
    var target = normalizeLang(accent);
    return sortVoices((voices || []).filter(function (v) { return normalizeLang(v.lang) === target; }), accent);
  }

  function voicesForAccent(voices, accent) {
    var exact = exactAccentVoices(voices, accent);
    if (exact.length) return exact;
    var anyEnglish = (voices || []).filter(function (v) { return normalizeLang(v.lang).indexOf("en") === 0; });
    return sortVoices(anyEnglish, accent);
  }

  function pickBestVoice(voices, accent) {
    var list = voicesForAccent(voices, accent);
    if (!list.length) return null;
    for (var i = 0; i < list.length; i++) {
      if (scoreVoice(list[i], accent) > -100) return list[i];
    }
    return list[0];
  }

  /* ============================================================
   * 3. Shadowing engine (framework-free, timer/synth injectable)
   * ============================================================ */

  function estimateWaitMs(text, setting) {
    if (setting !== "auto" && setting != null) {
      var secs = Number(setting);
      if (Number.isFinite(secs) && secs > 0) return Math.round(secs * 1000);
    }
    var words = wordCount(text);
    var autoSecs = 0.8 + words * 0.42;
    return Math.round(Math.min(12000, Math.max(2000, autoSecs * 1000)));
  }

  function ShadowingEngine(options) {
    var o = options || {};
    this.synth = o.synth || null;
    this.Utterance = o.Utterance || null;
    this.schedule = o.schedule || function (fn, ms) { return setTimeout(fn, ms); };
    this.cancelScheduled = o.cancelScheduled || function (h) { clearTimeout(h); };
    this.now = o.now || function () { return Date.now(); };
    this.onChange = o.onChange || function () {};
    this.cancelDelayMs = typeof o.cancelDelayMs === "number" ? o.cancelDelayMs : 30;
    // v1.3.3: pause between one sentence ending and the next starting (0 = immediate).
    this.sentenceGapMs = typeof o.sentenceGapMs === "number" ? Math.max(0, o.sentenceGapMs) : 0;

    this.sentences = [];
    this.index = 0;
    this.rate = 1;
    this.accent = "en-US";
    this.voice = null;
    this.mode = "continuous";   // "continuous" | "shadow"
    this.waitSetting = "auto";  // "auto" | "2" | "4" | "6" | "8"
    this.repeat = 1;            // 1 | 2 | 3 | Infinity
    this.state = "idle";        // "idle" | "speaking" | "waiting" | "paused"
    this.finished = false;
    this.repeatDone = 0;
    this.lastError = "";

    // v1.3.0: optional Deepgram Aura-2 streaming TTS backend (AuraSpeaker)
    this.aura = o.aura || null;
    this.provider = o.provider === "aura" ? "aura" : "os"; // "os" | "aura"
    this.auraModel = o.auraModel || "aura-2-thalia-en";
    this.auraFallback = false;   // true after an Aura failure -> OS TTS takes over
    this.auraError = null;       // { code, message }
    this.onAuraError = typeof o.onAuraError === "function" ? o.onAuraError : null;
    this.onUiError = typeof o.onUiError === "function" ? o.onUiError : null;

    // v1.3.1: visible progress. "" | "connecting" | "receiving" | "playing" (Aura path)
    this.stage = "";
    this.errorMessage = "";      // short message for the phase line (never silently swallowed)
    this.osStartTimeoutMs = typeof o.osStartTimeoutMs === "number" ? o.osStartTimeoutMs : 3000;

    this._token = 0;
    this._timer = null;
    this._watchdog = null;
    this._osStarted = false;
    this._waitDeadline = 0;
    this._waitRemaining = 0;
    this._waitTotal = 0;
    this._pausedFrom = null;
    this._utterance = null;
    this._canceledWhileBusy = false;
  }

  ShadowingEngine.prototype.load = function (sentences, startIndex) {
    this._stopSpeaking();
    this.sentences = Array.isArray(sentences) ? sentences.slice() : [];
    var last = Math.max(0, this.sentences.length - 1);
    var start = (typeof startIndex === "number" && Number.isFinite(startIndex)) ? Math.floor(startIndex) : 0;
    this.index = Math.max(0, Math.min(last, start));
    this.state = "idle";
    this.finished = false;
    this.repeatDone = 0;
    this._waitRemaining = 0;
    this._waitTotal = 0;
    this._pausedFrom = null;
    this.lastError = "";
    this.stage = "";
    this.errorMessage = "";
    this.auraFallback = false;
    this.auraError = null;
    this._emit();
  };

  ShadowingEngine.prototype.snapshot = function () {
    return {
      state: this.state,
      index: this.index,
      total: this.sentences.length,
      repeatDone: this.repeatDone,
      repeat: this.repeat,
      remainingMs: this.state === "waiting" ? this._waitRemaining : 0,
      waitTotal: this._waitTotal,
      rate: this.rate,
      accent: this.accent,
      mode: this.mode,
      waitSetting: this.waitSetting,
      finished: this.finished,
      error: this.lastError,
      errorMessage: this.errorMessage,
      engine: this.provider,
      stage: this.stage,
      auraModel: this.auraModel,
      auraFallback: !!this.auraFallback,
      auraError: this.auraError ? this.auraError.code : "",
      auraErrorMessage: this.auraError ? (this.auraError.message || "") : ""
    };
  };

  // Never swallow an exception from the view: surface it on the status line instead.
  ShadowingEngine.prototype._emit = function () {
    try { this.onChange(this.snapshot()); }
    catch (e) {
      this.lastError = "ui";
      this.errorMessage = "화면 표시 오류: " + ((e && e.message) || String(e));
      if (this.onUiError) { try { this.onUiError(e); } catch (e2) {} }
    }
  };

  ShadowingEngine.prototype._clearTimer = function () {
    if (this._timer != null) { this.cancelScheduled(this._timer); this._timer = null; }
  };

  ShadowingEngine.prototype._clearWatchdog = function () {
    if (this._watchdog != null) {
      try { this.cancelScheduled(this._watchdog); } catch (e) {}
      this._watchdog = null;
    }
  };

  ShadowingEngine.prototype._stopSpeaking = function () {
    this._token++;
    this._clearTimer();
    this._clearWatchdog();
    this._utterance = null;
    this.stage = "";
    this._osStarted = false;
    var wasBusy = !!(this.synth && (this.synth.speaking || this.synth.pending));
    // v1.3.3: only cancel when the voice is really busy. On iOS speechSynthesis, a cancel()
    // issued right before speak() (even with nothing playing) makes the first syllable come out
    // clipped or doubled - the same "stutter at the front" heard with the Aura-2 audio.
    if (wasBusy) { try { this.synth.cancel(); } catch (e) {} }
    if (this.aura) { try { this.aura.stop(); } catch (e) {} }
    this._canceledWhileBusy = wasBusy;
    return this._token;
  };

  ShadowingEngine.prototype._scheduleSpeak = function (token) {
    this._clearTimer();
    var self = this;
    var busy = this._canceledWhileBusy || !!(this.synth && (this.synth.speaking || this.synth.pending));
    this._canceledWhileBusy = false;
    if (busy && this.cancelDelayMs > 0) {
      // Safari/Chrome can drop an utterance queued in the same tick as cancel(); nudge it 30ms later.
      this._timer = this.schedule(function () { self._timer = null; self._speak(token); }, this.cancelDelayMs);
    } else {
      this._speak(token);
    }
  };

  ShadowingEngine.prototype._speak = function (token) {
    if (token !== this._token || this.state !== "speaking") return;
    var item = this.sentences[this.index];
    if (!item) { this.state = "idle"; this._emit(); return; }
    if (this.provider === "aura" && this.aura && !this.auraFallback) {
      this._speakAura(token);
      return;
    }
    this._speakOs(token);
  };

  // Deepgram Aura-2 path: play the sentence's PCM audio (prefetched when possible) and
  // prefetch the next sentence while this one plays. A failure falls back to OS TTS.
  ShadowingEngine.prototype._speakAura = function (token) {
    var item = this.sentences[this.index];
    if (!item) { this.state = "idle"; this._emit(); return; }
    var self = this;
    this.stage = "connecting";
    this._emit();
    try {
      this.aura.play(item.text, this.auraModel, this.rate, {
        onStage: function (stage) {
          if (token !== self._token || self.state !== "speaking") return;
          if (!stage || self.stage === stage) return;
          self.stage = stage;
          self._emit();
        },
        onEnded: function () {
          if (token !== self._token || self.state !== "speaking") return;
          self.stage = "";
          self._afterSpoken(token);
        },
        onError: function (err) {
          if (token !== self._token || self.state !== "speaking") return;
          var code = (err && err.code) || "tts";
          self.lastError = "deepgram:" + code;
          self.stage = "";
          self.errorMessage = auraErrorShort(err || { code: code });
          self.auraFallback = true;
          self.auraError = { code: code, message: (err && err.message) || "Deepgram 연결에 실패했어요.", short: self.errorMessage };
          if (self.onAuraError) { try { self.onAuraError(self.auraError); } catch (e) {} }
          self._emit();
          // 키 없음·연결 실패·무응답 시에는 같은 문장을 OS TTS로 자동으로 이어 읽는다.
          self._speakOs(token);
        }
      });
    } catch (e) {
      this.lastError = "deepgram:playback";
      this.stage = "";
      this.errorMessage = (e && e.code) ? auraErrorShort(e) : "오디오 재생 실패";
      this.auraFallback = true;
      this.auraError = { code: (e && e.code) || "playback", message: (e && e.message) || "오디오를 재생하지 못했어요.", short: this.errorMessage };
      if (this.onAuraError) { try { this.onAuraError(this.auraError); } catch (e2) {} }
      this._emit();
      this._speakOs(token);
      return;
    }
    this._prefetchAura(this.index + 1);
  };

  ShadowingEngine.prototype._prefetchAura = function (nextIndex) {
    if (!this.aura || !this.aura.prefetch) return;
    var next = this.sentences[nextIndex];
    if (!next) return;
    try { this.aura.prefetch(next.text, this.auraModel); } catch (e) {}
  };

  ShadowingEngine.prototype._speakOs = function (token) {
    if (token !== this._token || this.state !== "speaking") return;
    var item = this.sentences[this.index];
    if (!item) { this.state = "idle"; this._emit(); return; }
    if (!this.synth || !this.Utterance) {
      this.lastError = "unsupported";
      this.errorMessage = "이 브라우저에서는 OS TTS를 쓸 수 없어요";
      this.state = "idle";
      this._emit();
      return;
    }
    var self = this;
    var utt;
    try {
      utt = new this.Utterance(item.text);
    } catch (e) {
      this.lastError = "utterance";
      this.errorMessage = "OS TTS 문장을 만들지 못했어요";
      this.state = "idle";
      this._emit();
      return;
    }
    utt.lang = this.accent || "en-US";
    if (this.voice) utt.voice = this.voice;
    utt.rate = this.rate;
    utt.pitch = 1;
    utt.volume = 1;
    this._osStarted = false;
    utt.onstart = function () {
      self._osStarted = true;
      self._clearWatchdog();
      if (self.lastError === "os-no-start" || self.lastError === "os-blocked") {
        self.lastError = self.auraError ? ("deepgram:" + self.auraError.code) : "";
        self.errorMessage = self.auraError ? auraErrorShort(self.auraError) : "";
        self._emit();
      }
    };
    utt.onend = function () {
      self._osStarted = true;
      if (token !== self._token || self.state !== "speaking") return;
      self._afterSpoken(token);
    };
    utt.onerror = function (event) {
      if (token !== self._token || self.state !== "speaking") return;
      var err = event && event.error;
      if (err === "interrupted" || err === "canceled") return;
      self.lastError = err || "speech-error";
      self.errorMessage = osSpeechErrorText(err);
      self._emit();
      self._afterSpoken(token);
    };
    this._utterance = utt;
    try { this.synth.speak(utt); } catch (e) {
      this.lastError = "speak-failed";
      this.errorMessage = "OS TTS 시작 실패";
    }
    // The engine had stopped after an OS-TTS block; a tap inside the gesture made it speak again.
    if (this.lastError === "os-no-start" && this.synth && (this.synth.speaking || this.synth.pending)) {
      this.lastError = this.auraError ? ("deepgram:" + this.auraError.code) : "";
      this.errorMessage = this.auraError ? auraErrorShort(this.auraError) : "";
      this._emit();
    }
    this._armOsWatchdog(token);
  };

  // iOS Safari silently ignores speechSynthesis.speak() when it is called outside the tap
  // gesture (e.g. the automatic fallback after a Deepgram failure). When nothing starts within
  // a couple of seconds, stop pretending to play and tell the user to tap 재생 once more.
  ShadowingEngine.prototype._armOsWatchdog = function (token) {
    this._clearWatchdog();
    var self = this;
    var ms = this.osStartTimeoutMs;
    if (!(ms > 0)) return;
    this._watchdog = this.schedule(function () {
      self._watchdog = null;
      if (token !== self._token || self.state !== "speaking" || self._osStarted) return;
      if (self.synth && (self.synth.speaking || self.synth.pending)) return;
      self.lastError = "os-no-start";
      self.errorMessage = "OS TTS가 시작되지 않았어요. 재생을 한 번 더 눌러 주세요.";
      self.state = "idle";
      self._emit();
    }, ms);
  };

  function osSpeechErrorText(code) {
    if (code === "not-allowed") return "iOS는 재생 버튼을 누른 순간에만 소리를 시작해요. 재생을 한 번 더 눌러 주세요.";
    if (code === "audio-busy") return "다른 앱이 오디오를 쓰고 있어요";
    if (code === "language-unavailable" || code === "voice-unavailable") return "이 언어의 기기 보이스가 없어요";
    if (code === "synthesis-unavailable") return "OS TTS가 준비되지 않았어요";
    return "OS TTS 오류" + (code ? " (" + code + ")" : "");
  }

  ShadowingEngine.prototype._afterSpoken = function (token) {
    this.repeatDone += 1;
    var moreRepeats = this.repeat === Infinity || this.repeatDone < this.repeat;
    if (moreRepeats) {
      this._emit();
      this._speakLater(token);
      return;
    }
    if (this.index >= this.sentences.length - 1) {
      this.finished = true;
      this.state = "idle";
      this._emit();
      return;
    }
    if (this.mode === "shadow") { this._startWaiting(); return; }
    this._playIndexLater(this.index + 1);
  };

  // v1.3.3: never start the next sentence inside the media element's own `ended` handler.
  // WebKit can replay the resource that just finished when a new src/play lands in that same
  // task, and iOS speechSynthesis has the same habit right after an utterance ends. A short
  // gap (default 0 for the engine, 45 ms in the app) lets the audio stack settle and gives a
  // natural seam between sentences.
  ShadowingEngine.prototype._speakLater = function (token) {
    var ms = this.sentenceGapMs;
    if (!(ms > 0)) { this._speak(token); return; }
    var self = this;
    this._clearTimer();
    this._timer = this.schedule(function () {
      self._timer = null;
      if (token !== self._token || self.state !== "speaking") return;
      self._speak(token);
    }, ms);
  };

  ShadowingEngine.prototype._playIndexLater = function (index) {
    var ms = this.sentenceGapMs;
    if (!(ms > 0)) { this._playIndex(index); return; }
    var self = this;
    this._clearTimer();
    this._timer = this.schedule(function () {
      self._timer = null;
      if (self.state !== "speaking") return;
      self._playIndex(index);
    }, ms);
  };

  ShadowingEngine.prototype._playIndex = function (index) {
    var last = Math.max(0, this.sentences.length - 1);
    this.index = Math.max(0, Math.min(last, index));
    this.repeatDone = 0;
    this.finished = false;
    this._waitRemaining = 0;
    this._waitTotal = 0;
    this._pausedFrom = null;
    var token = this._stopSpeaking();
    this.state = "speaking";
    this._emit();
    this._scheduleSpeak(token);
  };

  ShadowingEngine.prototype._startWaiting = function () {
    var item = this.sentences[this.index];
    if (!item) return;
    var ms = estimateWaitMs(item.text, this.waitSetting);
    var token = this._stopSpeaking();
    this.state = "waiting";
    this._waitTotal = ms;
    this._waitRemaining = ms;
    this._waitDeadline = this.now() + ms;
    this._pausedFrom = null;
    this._emit();
    this._tickWait(token);
  };

  ShadowingEngine.prototype._tickWait = function (token) {
    this._clearTimer();
    if (token !== this._token || this.state !== "waiting") return;
    var remaining = this._waitDeadline - this.now();
    if (remaining <= 0) {
      this._waitRemaining = 0;
      if (this.index >= this.sentences.length - 1) {
        this.finished = true;
        this.state = "idle";
        this._emit();
        return;
      }
      this._playIndex(this.index + 1);
      return;
    }
    this._waitRemaining = remaining;
    this._emit();
    var self = this;
    this._timer = this.schedule(function () {
      self._timer = null;
      self._tickWait(token);
    }, Math.min(100, Math.max(15, remaining)));
  };

  ShadowingEngine.prototype.toggle = function () {
    if (this.state === "speaking" || this.state === "waiting") { this.pause(); return; }
    if (this.state === "paused") { this.resume(); return; }
    if (!this.sentences.length) return;
    if (this.finished) { this.index = 0; this.finished = false; }
    this._playIndex(this.index);
  };

  ShadowingEngine.prototype.pause = function () {
    if (this.state !== "speaking" && this.state !== "waiting") return;
    this._pausedFrom = this.state;
    if (this.state === "waiting") {
      this._waitRemaining = Math.max(0, this._waitDeadline - this.now());
    }
    this._stopSpeaking();
    this.state = "paused";
    this._emit();
  };

  ShadowingEngine.prototype.resume = function () {
    if (this.state !== "paused" || !this.sentences.length) return;
    var from = this._pausedFrom;
    this._pausedFrom = null;
    if (from === "waiting" && this.mode === "shadow" && this._waitRemaining > 0) {
      var waitToken = this._stopSpeaking();
      this.state = "waiting";
      this._waitDeadline = this.now() + this._waitRemaining;
      this._emit();
      this._tickWait(waitToken);
      return;
    }
    var token = this._stopSpeaking();
    this.state = "speaking";
    this._emit();
    this._scheduleSpeak(token);
  };

  ShadowingEngine.prototype.replay = function () {
    if (!this.sentences.length) return;
    this._playIndex(this.index);
  };

  ShadowingEngine.prototype.jump = function (index) {
    if (!this.sentences.length) return;
    this._playIndex(index);
  };

  ShadowingEngine.prototype.step = function (delta) {
    if (!this.sentences.length) return;
    var last = this.sentences.length - 1;
    var active = this.state === "speaking" || this.state === "waiting";
    var paused = this.state === "paused";
    if (delta > 0 && this.index >= last) {
      if (active) {
        this._stopSpeaking();
        this.finished = true;
        this.state = "idle";
        this._pausedFrom = null;
        this._emit();
      }
      return;
    }
    var target = Math.max(0, Math.min(last, this.index + delta));
    this.finished = false;
    if (active) { this._playIndex(target); return; }
    this._stopSpeaking();
    this.index = target;
    this.repeatDone = 0;
    this._waitRemaining = 0;
    this._waitTotal = 0;
    this._pausedFrom = null;
    this.state = paused ? "paused" : "idle";
    this._emit();
  };

  ShadowingEngine.prototype.setRate = function (rate) {
    var r = Math.max(0.4, Math.min(2, Number(rate)));
    if (!Number.isFinite(r) || Math.abs(r - this.rate) < 1e-9) return;
    this.rate = Math.round(r * 100) / 100;
    if (this.state === "speaking") {
      var token = this._stopSpeaking();
      this._emit();
      this._scheduleSpeak(token);
      return;
    }
    this._emit();
  };

  ShadowingEngine.prototype.setVoice = function (accent, voice) {
    var nextAccent = accent || "en-US";
    var nextVoice = voice || null;
    var changed = this.accent !== nextAccent || this.voice !== nextVoice;
    this.accent = nextAccent;
    this.voice = nextVoice;
    if (changed && this.state === "speaking") {
      var token = this._stopSpeaking();
      this._emit();
      this._scheduleSpeak(token);
      return;
    }
    if (changed) this._emit();
  };

  // Accent + OS voice + Aura model change together: restart a speaking sentence only once.
  ShadowingEngine.prototype.setVoiceProfile = function (accent, voice, auraModel) {
    var nextAccent = accent || "en-US";
    var nextVoice = voice || null;
    var nextModel = auraModel || this.auraModel;
    var changed = this.accent !== nextAccent || this.voice !== nextVoice || this.auraModel !== nextModel;
    if (!changed) return;
    this.accent = nextAccent;
    this.voice = nextVoice;
    this.auraModel = nextModel;
    this.auraFallback = false;
    this.auraError = null;
    this.errorMessage = "";
    if (this.state === "speaking") {
      var token = this._stopSpeaking();
      this._emit();
      this._scheduleSpeak(token);
      return;
    }
    this._emit();
  };

  ShadowingEngine.prototype.setProvider = function (provider) {
    var next = provider === "aura" ? "aura" : "os";
    if (next === this.provider) { this._emit(); return; }
    this.provider = next;
    this.auraFallback = false;
    this.auraError = null;
    this.errorMessage = "";
    if (this.state === "speaking") {
      var token = this._stopSpeaking();
      this._emit();
      this._scheduleSpeak(token);
      return;
    }
    this._emit();
  };

  ShadowingEngine.prototype.setAuraModel = function (model) {
    var next = model || "aura-2-thalia-en";
    if (this.auraModel === next) return;
    this.auraModel = next;
    this.auraFallback = false;
    this.auraError = null;
    this.errorMessage = "";
    if (this.state === "speaking" && this.provider === "aura") {
      var token = this._stopSpeaking();
      this._emit();
      this._scheduleSpeak(token);
      return;
    }
    this._emit();
  };

  // Called when the API key changes or is cleared: let Aura be tried again.
  ShadowingEngine.prototype.resetAura = function () {
    this.auraFallback = false;
    this.auraError = null;
    this.errorMessage = "";
  };

  ShadowingEngine.prototype.setMode = function (mode) {
    var next = mode === "shadow" ? "shadow" : "continuous";
    if (next === this.mode) return;
    this.mode = next;
    if (next === "continuous" && this.state === "waiting") {
      if (this.index >= this.sentences.length - 1) {
        this.finished = true;
        this.state = "idle";
        this._emit();
      } else {
        this._playIndex(this.index + 1);
      }
      return;
    }
    this._emit();
  };

  ShadowingEngine.prototype.setWaitSetting = function (setting) {
    var next = setting === "auto" ? "auto" : String(setting);
    this.waitSetting = next;
    if (this.state === "waiting") {
      var item = this.sentences[this.index];
      var ms = estimateWaitMs(item ? item.text : "", next);
      this._waitTotal = ms;
      this._waitRemaining = ms;
      this._waitDeadline = this.now() + ms;
    }
    this._emit();
  };

  ShadowingEngine.prototype.setRepeat = function (value) {
    var v = (value === Infinity || value === "inf" || value === "Infinity") ? Infinity : Math.max(1, Math.floor(Number(value) || 1));
    this.repeat = v;
    this._emit();
  };

  /* ============================================================
   * 3b. Deepgram Aura-2 streaming TTS (wss://api.deepgram.com/v1/speak)
   *
   * Official docs checked 2026-12 (developers.deepgram.com):
   *  - Browser clients authenticate with the Sec-WebSocket-Protocol subprotocols
   *    `["token", <api key>]` (custom Authorization headers are not allowed in browsers).
   *  - Streaming output encodings: linear16 / mulaw / alaw only (no mp3); sample_rate 24000.
   *  - Aura-2 UK (en-GB) voices: aura-2-draco-en (male), aura-2-pandora-en (female).
   *  - Limits: 2000 chars per Speak, 2400 chars/min per socket, 20 Flush per 60 s,
   *    60 min per connection. -> one short WebSocket per sentence (Speak -> Flush -> Close)
   *    keeps every sentence far inside those limits.
   * ============================================================ */

  var AURA2_ENDPOINT = "wss://api.deepgram.com/v1/speak";
  var AURA2_SAMPLE_RATE = 24000;
  var AURA2_MAX_CHARS = 2000;

  // Model ids verified against the official "Voices and languages" table
  // (developers.deepgram.com/docs/tts-models).
  var AURA2_VOICES = {
    "en-US": [
      { id: "aura-2-thalia-en", name: "Thalia", note: "여성 · 기본" },
      { id: "aura-2-asteria-en", name: "Asteria", note: "여성" },
      { id: "aura-2-luna-en", name: "Luna", note: "여성" },
      { id: "aura-2-orion-en", name: "Orion", note: "남성" },
      { id: "aura-2-apollo-en", name: "Apollo", note: "남성" }
    ],
    "en-GB": [
      { id: "aura-2-draco-en", name: "Draco", note: "남성 · 기본" },
      { id: "aura-2-pandora-en", name: "Pandora", note: "여성" }
    ]
  };

  function auraVoicesForAccent(accent) {
    var key = accent === "en-GB" ? "en-GB" : "en-US";
    return AURA2_VOICES[key].map(function (v) { return { id: v.id, name: v.name, note: v.note }; });
  }

  function defaultAuraVoiceForAccent(accent) {
    return auraVoicesForAccent(accent)[0].id;
  }

  function isAuraVoice(model, accent) {
    var keys = accent ? [accent === "en-GB" ? "en-GB" : "en-US"] : ["en-US", "en-GB"];
    for (var k = 0; k < keys.length; k++) {
      var list = AURA2_VOICES[keys[k]];
      for (var i = 0; i < list.length; i++) if (list[i].id === model) return true;
    }
    return false;
  }

  function buildDeepgramSpeakUrl(model, opts) {
    var o = opts || {};
    var base = o.endpoint || AURA2_ENDPOINT;
    var m = model || "aura-2-thalia-en";
    var sr = o.sampleRate || AURA2_SAMPLE_RATE;
    return base + "?model=" + encodeURIComponent(m) + "&encoding=linear16&sample_rate=" + encodeURIComponent(String(sr));
  }

  function auraError(code, message, short) {
    var e = new Error(message || code);
    e.code = code;
    if (short) e.short = short;
    return e;
  }

  // Short labels shown on the phase line (the full message goes to the Deepgram status note).
  var AURA_ERROR_TEXT = {
    "no-key": "Deepgram 키 없음",
    "invalid-key": "Deepgram 키 형식 오류",
    "no-websocket": "WebSocket 미지원",
    "connect": "Deepgram 연결 실패",
    "network": "Deepgram 연결 실패",
    "timeout": "Deepgram 무응답",
    "rate-limit": "Deepgram 한도 초과",
    "too-long": "문장 2,000자 초과",
    "server": "Deepgram 서버 오류",
    "protocol": "Deepgram 요청 거부",
    "empty-audio": "Deepgram 오디오 없음",
    "empty-text": "빈 문장",
    "playback": "오디오 재생 실패",
    "no-audio-element": "오디오 요소 없음",
    "no-audio-context": "오디오 엔진 없음",
    "no-audio-output": "오디오 출력 없음",
    "no-blob": "오디오 파일 생성 실패",
    "no-tts": "Deepgram 클라이언트 없음",
    "tts": "Deepgram 합성 실패"
  };

  function auraErrorShort(err) {
    if (!err) return "알 수 없는 오류";
    if (err.short) return String(err.short);
    var code = err.code || "";
    if (AURA_ERROR_TEXT[code]) return AURA_ERROR_TEXT[code];
    return String(err.message || code || "오류");
  }

  function concatUint8(chunks) {
    var total = 0;
    for (var i = 0; i < chunks.length; i++) total += chunks[i].length;
    var out = new Uint8Array(total);
    var offset = 0;
    for (var j = 0; j < chunks.length; j++) {
      out.set(chunks[j], offset);
      offset += chunks[j].length;
    }
    return out;
  }

  // Deepgram linear16: 16-bit little-endian signed mono PCM -> Float32 [-1, 1) for Web Audio.
  function pcm16ToFloat32(bytes) {
    var len = bytes.length - (bytes.length % 2);
    var n = len / 2;
    var out = new Float32Array(n);
    var view = new DataView(bytes.buffer, bytes.byteOffset, len);
    for (var i = 0; i < n; i++) out[i] = view.getInt16(i * 2, true) / 32768;
    return out;
  }

  function mapDeepgramClose(code, reason) {
    var r = String(reason || "");
    if (code === 1008 && r.indexOf("DATA-0001") !== -1) {
      return auraError("rate-limit", "Deepgram 분당 글자 수 한도를 넘었어요. 잠시 후 다시 시도해 주세요.");
    }
    if (code === 1009) {
      return auraError("too-long", "문장이 Deepgram 입력 한도(2,000자)를 넘었어요.");
    }
    if (code === 1011 && r.indexOf("NET-0003") !== -1) {
      return auraError("timeout", "Deepgram 연결 시간이 길어 끝났어요. 다시 시도해 주세요.");
    }
    if (code === 1011) {
      return auraError("server", "Deepgram 서버 오류예요. 잠시 후 다시 시도해 주세요.");
    }
    if (code === 1008 || code === 1003) {
      return auraError("protocol", "Deepgram 요청 형식이 거부됐어요.");
    }
    return auraError("network", "Deepgram 연결에 실패했어요. API 키와 네트워크를 확인해 주세요.");
  }

  // One WebSocket per sentence: Speak -> Flush -> receive binary PCM -> Flushed -> Close.
  // Resolves { samples: Float32Array, sampleRate, duration, text, model }.
  function DeepgramTTS(opts) {
    var o = opts || {};
    this.apiKey = String(o.apiKey || "").trim();
    this.WebSocketImpl = o.WebSocket || (typeof WebSocket !== "undefined" ? WebSocket : null);
    this.sampleRate = o.sampleRate || AURA2_SAMPLE_RATE;
    this.endpoint = o.endpoint || AURA2_ENDPOINT;
    this.timeoutMs = typeof o.timeoutMs === "number" ? o.timeoutMs : 30000;
    this.schedule = o.schedule || function (fn, ms) { return setTimeout(fn, ms); };
    this.cancel = o.cancel || function (h) { clearTimeout(h); };
  }

  DeepgramTTS.prototype.setApiKey = function (key) {
    this.apiKey = String(key == null ? "" : key).trim();
  };

  DeepgramTTS.prototype.hasKey = function () {
    return !!this.apiKey;
  };

  // v1.3.1: reports progress (connecting -> receiving) and only fails after `timeoutMs` of
  // *silence*: the timer is re-armed on open, on every audio frame and on Flushed, so a
  // slow-but-working stream never times out while a dead socket fails in 6 seconds.
  DeepgramTTS.prototype.synthesize = function (text, model, onProgress) {
    var self = this;
    return new Promise(function (resolve, reject) {
      function notify(stage) {
        if (typeof onProgress !== "function") return;
        try { onProgress({ stage: stage }); } catch (e) {}
      }
      var key = String(self.apiKey || "").trim();
      if (!key) { reject(auraError("no-key", "Deepgram API 키가 없어요. 발음 패널에서 키를 입력해 주세요.")); return; }
      if (/\s/.test(key)) { reject(auraError("invalid-key", "Deepgram API 키에 공백이 없어야 해요.")); return; }
      var WS = self.WebSocketImpl || (typeof WebSocket !== "undefined" ? WebSocket : null);
      if (!WS) { reject(auraError("no-websocket", "이 브라우저에서는 WebSocket을 쓸 수 없어요.")); return; }
      var spoken = String(text == null ? "" : text).replace(/\s+/g, " ").trim();
      if (spoken.length > AURA2_MAX_CHARS) spoken = spoken.slice(0, AURA2_MAX_CHARS);
      if (!spoken) { reject(auraError("empty-text", "빈 문장은 읽을 수 없어요.")); return; }

      var waitSecs = Math.max(1, Math.round(self.timeoutMs / 1000));
      notify("connecting");

      var url = buildDeepgramSpeakUrl(model, { sampleRate: self.sampleRate, endpoint: self.endpoint });
      var ws;
      try { ws = new WS(url, ["token", key]); }
      catch (e) {
        reject(auraError("connect", "Deepgram 연결을 열지 못했어요. " + ((e && e.message) || ""), "Deepgram 연결 실패"));
        return;
      }
      try { ws.binaryType = "arraybuffer"; } catch (e2) {}

      var chunks = [];
      var carry = null;   // v1.3.3: trailing odd byte of a frame, joined to the next frame so
                          // every chunk is a whole number of 16-bit samples (no byte shift).
      var pendingBlobs = 0;
      var settled = false;
      var flushed = false;
      var timer = null;

      function clearTimer() {
        if (timer != null) { try { self.cancel(timer); } catch (e) {} timer = null; }
      }
      // Watchdog: restarted on every sign of life from Deepgram.
      function armTimer() {
        clearTimer();
        timer = self.schedule(function () {
          timer = null;
          fail(auraError("timeout", "Deepgram 응답이 " + waitSecs + "초 넘게 없어요. OS TTS로 대체했어요.", "Deepgram 무응답(" + waitSecs + "초)"));
        }, self.timeoutMs);
      }
      function closeSocket() {
        try { if (ws.readyState === 0 || ws.readyState === 1) ws.close(); } catch (e) {}
      }
      function fail(err) {
        if (settled) return;
        settled = true;
        clearTimer();
        closeSocket();
        reject(err);
      }
      function finish() {
        if (settled) return;
        settled = true;
        clearTimer();
        var bytes = concatUint8(chunks);
        var samples = pcm16ToFloat32(bytes);
        closeSocket();
        if (!samples.length) { reject(auraError("empty-audio", "Deepgram이 오디오를 보내지 않았어요.")); return; }
        resolve({
          samples: samples,
          pcm16: bytes,
          sampleRate: self.sampleRate,
          duration: samples.length / self.sampleRate,
          text: spoken,
          model: model || ""
        });
      }
      function maybeFinish() {
        if (settled || !flushed || pendingBlobs > 0) return;
        finish();
      }
      function send(obj) {
        try { ws.send(JSON.stringify(obj)); } catch (e) {}
      }
      function pushBytes(u8) {
        if (!u8 || !u8.length) return;
        var data = u8;
        if (carry !== null) {
          var merged = new Uint8Array(carry.length + data.length);
          merged.set(carry, 0);
          merged.set(data, carry.length);
          carry = null;
          data = merged;
        }
        if (data.length % 2 === 1) {
          carry = data.slice(data.length - 1);
          data = data.subarray(0, data.length - 1);
        }
        if (data.length) chunks.push(data);
        armTimer();
      }

      ws.onopen = function () {
        armTimer();
        notify("receiving");
        send({ type: "Speak", text: spoken });
        send({ type: "Flush" });
      };
      ws.onmessage = function (ev) {
        if (settled) return;
        var data = (ev && typeof ev === "object" && "data" in ev) ? ev.data : ev;
        if (typeof data === "string") {
          var msg;
          try { msg = JSON.parse(data); } catch (e) { return; }
          var type = msg && msg.type;
          if (type === "Flushed") {
            flushed = true;
            send({ type: "Close" });
            armTimer();
            maybeFinish();
          } else if (type === "Error" || type === "error") {
            fail(auraError("server", (msg && (msg.message || msg.description)) || "Deepgram 서버 오류"));
          }
          // Metadata / Warning frames need no action.
          return;
        }
        // v1.3.3: Deepgram sends every audio frame of the sentence before `Flushed`. A binary
        // frame that arrives after `Flushed` (already sent Close) belongs to nothing we asked
        // for; appending it would repeat audio at the end, so it is dropped.
        if (flushed) return;
        if (data && typeof data === "object" && typeof data.arrayBuffer === "function") {
          // Blob frame (browsers that ignore binaryType="arraybuffer")
          pendingBlobs++;
          armTimer();
          data.arrayBuffer().then(function (buf) {
            pendingBlobs--;
            if (!settled) { pushBytes(new Uint8Array(buf)); maybeFinish(); }
          }, function () { pendingBlobs--; maybeFinish(); });
          return;
        }
        if (typeof ArrayBuffer !== "undefined" && data instanceof ArrayBuffer) {
          pushBytes(new Uint8Array(data));
          return;
        }
        if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView && ArrayBuffer.isView(data)) {
          pushBytes(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
          return;
        }
      };
      ws.onerror = function () {
        fail(auraError("network", "Deepgram 연결에 실패했어요. API 키와 네트워크를 확인해 주세요."));
      };
      ws.onclose = function (ev) {
        if (settled) return;
        var code = ev && ev.code;
        var reason = (ev && ev.reason) || "";
        if (!flushed && (code === 1008 || code === 1009 || code === 1011 || code === 1003)) {
          fail(mapDeepgramClose(code, reason));
          return;
        }
        if (flushed || chunks.length) { flushed = true; maybeFinish(); return; }
        fail(mapDeepgramClose(code, reason));
      };

      armTimer();
    });
  };

  /* ---------- audio output (browser Web Audio; injectable for tests) ---------- */

  function WebAudioOutput() {
    this.ctx = null;
  }

  WebAudioOutput.prototype.ensureContext = function () {
    if (this.ctx) {
      if (this.ctx.state === "suspended" && typeof this.ctx.resume === "function") {
        try { this.ctx.resume(); } catch (e) {}
      }
      return this.ctx;
    }
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) return null;
    try { this.ctx = new AC(); } catch (e) { this.ctx = null; return null; }
    if (this.ctx.state === "suspended" && typeof this.ctx.resume === "function") {
      try { this.ctx.resume(); } catch (e) {}
    }
    return this.ctx;
  };

  // Must be called inside the user's tap/click handler so iOS Safari unlocks audio.
  WebAudioOutput.prototype.unlock = function () {
    this.ensureContext();
  };

  WebAudioOutput.prototype.play = function (audio, rate, onEnded, onError) {
    var ctx = this.ensureContext();
    if (!ctx) throw auraError("no-audio-context", "이 브라우저에서는 오디오 재생을 쓸 수 없어요.");
    // iOS Safari: a context created/resumed outside a gesture stays suspended. Try to resume and
    // give up loudly (instead of playing into silence) when it is still suspended shortly after.
    if (ctx.state === "suspended" && typeof ctx.resume === "function") {
      try {
        var pr = ctx.resume();
        if (pr && typeof pr.catch === "function") pr.catch(function () {});
      } catch (e) {}
    }
    var samples = audio.samples;
    var sr = audio.sampleRate || AURA2_SAMPLE_RATE;
    var buf = ctx.createBuffer(1, samples.length, sr);
    if (typeof buf.copyToChannel === "function") {
      buf.copyToChannel(samples, 0);
    } else {
      var ch = buf.getChannelData(0);
      for (var i = 0; i < samples.length; i++) ch[i] = samples[i];
    }
    var src = ctx.createBufferSource();
    src.buffer = buf;
    var r = Math.max(0.4, Math.min(2, Number(rate) || 1));
    if (src.playbackRate) src.playbackRate.value = r;
    var gain = (typeof ctx.createGain === "function") ? ctx.createGain() : null;
    if (gain) {
      if (gain.gain) gain.gain.value = 1;
      src.connect(gain);
      gain.connect(ctx.destination);
    } else {
      src.connect(ctx.destination);
    }
    var handle = {
      source: src, gain: gain, ended: false,
      stop: function () {
        if (handle.ended) return;
        handle.ended = true;
        try { src.onended = null; } catch (e) {}
        try { src.stop(); } catch (e) {}
        try { src.disconnect(); } catch (e) {}
        try { if (gain) gain.disconnect(); } catch (e) {}
      }
    };
    src.onended = function () {
      if (handle.ended) return;
      handle.ended = true;
      try { src.disconnect(); } catch (e) {}
      try { if (gain) gain.disconnect(); } catch (e) {}
      if (typeof onEnded === "function") onEnded();
    };
    try { src.start(0); }
    catch (e) {
      handle.ended = true;
      throw auraError("playback", "오디오를 시작하지 못했어요.");
    }
    if (ctx.state === "suspended" && typeof global.setTimeout === "function") {
      var resumeCheck = global.setTimeout(function () {
        if (handle.ended || ctx.state !== "suspended") return;
        handle.stop();
        if (typeof onError === "function") {
          onError(auraError("audio-suspended", "iOS가 오디오를 열지 못했어요. 재생을 한 번 더 눌러 주세요.", "오디오 잠금 해제 실패"));
        }
      }, 1500);
      handle.resumeTimer = resumeCheck;
      var prevStop = handle.stop;
      handle.stop = function () {
        try { global.clearTimeout(resumeCheck); } catch (e) {}
        prevStop();
      };
    }
    return handle;
  };

  WebAudioOutput.prototype.stop = function (handle) {
    if (handle && typeof handle.stop === "function") handle.stop();
  };

  /* ---------- v1.3.1: media-channel output (<audio> + WAV) for iOS Safari ----------
   *
   * iPhone Safari: Web Audio output is muted by the ring/silent switch and an AudioContext
   * started outside the tap stays suspended (silent). An <audio> element that was played once
   * inside the tap keeps working for the rest of the session and uses the media audio channel,
   * so it plays even in silent mode. Deepgram's linear16/24 kHz PCM gets a 44-byte WAV header
   * and is handed to the element as a blob URL.
   * ============================================================ */

  function float32ToPcm16(samples) {
    var n = samples ? samples.length : 0;
    var out = new Uint8Array(n * 2);
    var view = new DataView(out.buffer);
    for (var i = 0; i < n; i++) {
      var s = Number(samples[i]) || 0;
      if (s > 1) s = 1; else if (s < -1) s = -1;
      view.setInt16(i * 2, s < 0 ? Math.round(s * 32768) : Math.round(s * 32767), true);
    }
    return out;
  }

  // 16-bit little-endian mono PCM -> a complete mono WAV file (44-byte RIFF header + data).
  function pcm16ToWav(pcm16, sampleRate) {
    var bytes = (pcm16 && typeof pcm16.length === "number") ? pcm16 : new Uint8Array(0);
    var dataLen = bytes.length - (bytes.length % 2);
    var sr = Number(sampleRate) || AURA2_SAMPLE_RATE;
    var buf = new ArrayBuffer(44 + dataLen);
    var view = new DataView(buf);
    var tag = function (off, s) { for (var i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
    tag(0, "RIFF"); view.setUint32(4, 36 + dataLen, true);
    tag(8, "WAVE");
    tag(12, "fmt "); view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);            // PCM
    view.setUint16(22, 1, true);            // mono
    view.setUint32(24, sr, true);           // sample rate
    view.setUint32(28, sr * 2, true);       // byte rate (mono, 16-bit)
    view.setUint16(32, 2, true);            // block align
    view.setUint16(34, 16, true);           // bits per sample
    tag(36, "data"); view.setUint32(40, dataLen, true);
    if (dataLen) new Uint8Array(buf, 44, dataLen).set(bytes.subarray ? bytes.subarray(0, dataLen) : bytes.slice(0, dataLen));
    return buf;
  }

  // v1.3.3: 3 ms fade-in / 5 ms fade-out at the sentence edges so the seam is clean. A hard
  // start (and a hard cut at the end) makes a click that on a phone speaker sounds like a
  // stuttered first syllable. Very short clips are left untouched.
  function applyEdgeFade(pcm16, sampleRate) {
    var bytes = (pcm16 && typeof pcm16.length === "number") ? pcm16 : null;
    if (!bytes) return bytes;
    var n = (bytes.length - (bytes.length % 2)) / 2;
    if (n < 8) return bytes;
    var sr = Number(sampleRate) || AURA2_SAMPLE_RATE;
    var inN = Math.min(Math.round(sr * 0.003), Math.floor(n / 2));
    var outN = Math.min(Math.round(sr * 0.005), Math.floor(n / 2));
    if (inN < 1 && outN < 1) return bytes;
    var out = new Uint8Array(bytes.length);
    out.set(bytes);
    var view = new DataView(out.buffer);
    var i, g, idx;
    for (i = 0; i < inN; i++) {
      g = i / inN;
      view.setInt16(i * 2, Math.round(view.getInt16(i * 2, true) * g), true);
    }
    for (i = 0; i < outN; i++) {
      g = i / outN;
      idx = n - 1 - i;
      view.setInt16(idx * 2, Math.round(view.getInt16(idx * 2, true) * g), true);
    }
    return out;
  }

  // v1.3.3: the old unlock WAV carried a zero-length data chunk. WebKit reports that empty
  // buffer as an error / an instantly ended resource, and an element left in that state is the
  // one that later replayed the previous blob from its start. This one holds 40 ms of real
  // silence (8 kHz, 320 frames) so the element ends its unlock cleanly.
  var SILENT_WAV_URI =
    "data:audio/wav;base64,UklGRqQCAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YYACAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" +
    "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

  var MEDIA_READY_TIMEOUT_MS = 600;
  var MEDIA_READY_FALLBACK_MS = 60;

  // Hosts without timers (unit-test sandboxes) still get an immediate start.
  function mediaDelay(fn, ms) {
    if (typeof global.setTimeout === "function") return global.setTimeout(fn, ms);
    fn();
    return 0;
  }
  function mediaCancelDelay(h) {
    if (typeof global.clearTimeout !== "function") return;
    try { global.clearTimeout(h); } catch (e) {}
  }

  function MediaAudioOutput() {
    this.audio = null;
    this.current = null;
    this.unlocked = false;
  }

  MediaAudioOutput.supported = function () {
    return typeof global.Audio === "function" && !!global.URL && typeof global.URL.createObjectURL === "function" &&
      typeof global.Blob === "function";
  };

  MediaAudioOutput.prototype._ensure = function () {
    if (this.audio) return this.audio;
    if (!MediaAudioOutput.supported()) return null;
    var a;
    try { a = new global.Audio(); } catch (e) { return null; }
    try {
      a.setAttribute("playsinline", "");
      a.setAttribute("webkit-playsinline", "");
      a.playsInline = true;
      a.preload = "auto";
      a.volume = 1;
    } catch (e2) {}
    this.audio = a;
    return a;
  };

  // v1.3.3: detach every handler and put the element back to "no media" (pause -> drop src ->
  // load()). Without load() WebKit keeps the old media resource in the element's pipeline and
  // merely queues the new blob behind it, so the next play() starts from the *previous*
  // sentence's buffer - heard as the old opening repeated, then a stutter into the new one.
  MediaAudioOutput.prototype._detach = function (a) {
    if (!a) return;
    try {
      a.onended = null; a.onerror = null;
      a.onloadedmetadata = null; a.oncanplay = null; a.oncanplaythrough = null;
    } catch (e) {}
    if (typeof a.removeEventListener === "function") {
      var names = ["loadedmetadata", "canplay", "canplaythrough", "playing", "ended"];
      for (var i = 0; i < names.length; i++) {
        try { a.removeEventListener(names[i], this._onReady); } catch (e) {}
      }
    }
  };

  MediaAudioOutput.prototype._reset = function (a) {
    if (!a) return;
    this._detach(a);
    try { a.pause(); } catch (e) {}
    try { a.removeAttribute("src"); } catch (e) {}
    try { a.load(); } catch (e2) {}   // aborts a pending play() and empties the decoded buffer
  };

  // Call inside the tap/click handler: iOS Safari only lets a media element start later when it
  // has been played once from a user gesture.
  MediaAudioOutput.prototype.unlock = function () {
    var a = this._ensure();
    if (!a) return false;
    if (this.unlocked) return true;
    if (this.current) return true;   // a sentence already started inside this tap
    var self = this;
    this._reset(a);
    try {
      a.onerror = function () { self._reset(a); };   // a rejected unlock source must not stick
      a.src = SILENT_WAV_URI;
      var p = a.play();
      if (p && typeof p.then === "function") {
        p.then(function () {
          self.unlocked = true;
          if (!self.current) { try { a.pause(); } catch (e) {} }
        }, function () {});
      } else {
        self.unlocked = true;
        if (!self.current) { try { a.pause(); } catch (e) {} }
      }
    } catch (e) {}
    return true;
  };

  MediaAudioOutput.prototype.play = function (audio, rate, onEnded, onError) {
    var a = this._ensure();
    if (!a) throw auraError("no-audio-element", "이 브라우저에서는 <audio> 재생을 쓸 수 없어요.");
    this.stop();
    var self = this;
    var pcm = (audio && audio.pcm16 && audio.pcm16.length) ? audio.pcm16 : float32ToPcm16((audio && audio.samples) || null);
    if (!pcm || !pcm.length) throw auraError("empty-audio", "재생할 오디오가 비어 있어요.");
    var sr = (audio && audio.sampleRate) || AURA2_SAMPLE_RATE;
    var url;
    try {
      var wav = pcm16ToWav(applyEdgeFade(pcm, sr), sr);
      url = global.URL.createObjectURL(new global.Blob([wav], { type: "audio/wav" }));
    } catch (e) { throw auraError("no-blob", "오디오 파일을 만들지 못했어요."); }

    var handle = { ended: false, started: false, audible: false, source: "media", url: url, timers: [] };
    handle.clearTimers = function () {
      for (var i = 0; i < handle.timers.length; i++) {
        mediaCancelDelay(handle.timers[i])
      }
      handle.timers = [];
    };
    handle.stop = function () { self._abort(handle); };
    this.current = handle;

    var finish = function (err) {
      if (handle.ended) return;
      handle.ended = true;
      handle.clearTimers();
      self._detach(a);
      if (err) {
        // v1.3.3: says whether this sentence had already been heard. A sentence that really
        // played must never be restarted from the beginning by the Web Audio fallback (that is
        // the "same words twice" the user heard).
        try { err.mediaStarted = !!handle.audible; } catch (e) {}
        try { a.pause(); } catch (e) {}
      }
      try { global.URL.revokeObjectURL(url); } catch (e) {}
      if (self.current === handle) self.current = null;
      if (err) { if (typeof onError === "function") onError(err); }
      else if (typeof onEnded === "function") onEnded();
    };

    var applyRate = function () {
      var r = Math.max(0.4, Math.min(2, Number(rate) || 1));
      // iOS resets playbackRate when a new resource loads, so set both and re-apply after load.
      try { a.defaultPlaybackRate = r; } catch (e) {}
      try { a.playbackRate = r; } catch (e) {}
      try { if ("preservesPitch" in a) a.preservesPitch = true; } catch (e) {}
    };

    var start = function () {
      if (handle.ended || handle.started) return;
      handle.started = true;
      handle.clearTimers();
      applyRate();
      try { a.currentTime = 0; } catch (e) {}
      var played;
      try { played = a.play(); }
      catch (e) {
        finish(auraError("playback", "오디오를 시작하지 못했어요."));
        return;
      }
      if (played && typeof played.then === "function") {
        played.then(function () {}, function () {
          // iOS refused to start: the element counts as locked again, so the next tap
          // re-runs unlock() inside the gesture.
          self.unlocked = false;
          finish(auraError("playback", "오디오를 시작하지 못했어요. 재생을 한 번 더 눌러 주세요.", "오디오 시작 차단"));
        });
      }
    };

    var onReady = function () {
      if (handle.ended || handle.started) return;
      handle.clearTimers();
      start();
    };

    // Start only once the new blob is really loaded (canplay / loadedmetadata). Playing into a
    // still-loading element makes WebKit stall on the first frames and resume - the "stutter".
    var readyCheck = function () {
      if (handle.ended || handle.started) return;
      if (a.readyState >= 1) { onReady(); return; }
      handle.timers.push(mediaDelay(function () {
        if (handle.ended || handle.started) return;
        if (a.readyState >= 1) { onReady(); return; }
        // A source that never reports ready still gets one attempt (never a silent tap).
        handle.timers.push(mediaDelay(onReady, MEDIA_READY_TIMEOUT_MS));
      }, MEDIA_READY_FALLBACK_MS));
    };

    this._reset(a);
    a.onerror = function () { finish(auraError("playback", "오디오를 재생하지 못했어요.")); };
    a.onended = function () { if (handle.started) finish(null); };
    if (typeof a.addEventListener === "function") {
      try {
        a.addEventListener("playing", function () { handle.audible = true; });
      } catch (e) {}
    }
    if (typeof a.addEventListener === "function") {
      handle.onReady = onReady;
      this._onReady = onReady;
      try {
        a.addEventListener("loadedmetadata", onReady);
        a.addEventListener("canplay", onReady);
      } catch (e) {}
    }
    try { a.src = url; } catch (e) {
      finish(auraError("playback", "오디오를 불러오지 못했어요."));
      return handle;
    }
    try { a.load(); } catch (e2) {}
    readyCheck();
    return handle;
  };

  // Tear a handle down (pause + drop the source + revoke the blob). Used by stop() and by a
  // playback error, so a failed sentence can never keep playing under the Web Audio fallback.
  MediaAudioOutput.prototype._abort = function (handle) {
    if (!handle || handle.ended) return;
    handle.ended = true;
    if (typeof handle.clearTimers === "function") handle.clearTimers();
    var a = this.audio;
    if (a && handle.source === "media") this._reset(a);
    if (handle.url) { try { global.URL.revokeObjectURL(handle.url); } catch (e) {} }
    if (this.current === handle) this.current = null;
  };

  MediaAudioOutput.prototype.stop = function (handle) {
    var h = handle || this.current;
    if (h && typeof h.stop === "function") { try { h.stop(); } catch (e) {} }
    else if (h) this._abort(h);
    if (this.current === h) this.current = null;
  };

  // Primary output first (the <audio> media channel); Web Audio is used only if the media
  // element cannot start (e.g. a browser without HTMLAudioElement support).
  function HybridAudioOutput(primary, secondary) {
    this.primary = primary || null;
    this.secondary = secondary || null;
    this.current = null;
  }

  HybridAudioOutput.prototype.unlock = function () {
    if (this.primary && typeof this.primary.unlock === "function") {
      try { this.primary.unlock(); } catch (e) {}
    }
  };

  HybridAudioOutput.prototype.play = function (audio, rate, onEnded, onError) {
    var self = this;
    var facade = {
      ended: false, inner: null,
      stop: function () {
        facade.ended = true;
        var h = facade.inner;
        facade.inner = null;
        if (h && typeof h.stop === "function") { try { h.stop(); } catch (e) {} }
        if (self.current === facade) self.current = null;
      }
    };

    function run(output, isFallback) {
      var local = null;
      var handle = output.play(audio, rate, function () {
        if (facade.ended) return;
        facade.ended = true;
        facade.inner = null;
        if (self.current === facade) self.current = null;
        if (typeof onEnded === "function") onEnded();
      }, function (err) {
        if (facade.ended) return;
        var heard = !!(err && err.mediaStarted) || !!(local && local.audible);
        if (!isFallback && self.secondary && !heard) {
          // v1.3.3: silence the media element before the Web Audio fallback starts, so one
          // sentence can never come out of two outputs at once - and never restart a sentence
          // that was already being heard.
          try { output.stop(local || handle); } catch (e3) {}
          facade.inner = null;
          try { run(self.secondary, true); return; } catch (e2) {}
        }
        facade.ended = true;
        facade.inner = null;
        if (self.current === facade) self.current = null;
        if (typeof onError === "function") onError(err);
      });
      local = handle;
      facade.inner = handle;
    }

    if (this.primary) {
      try {
        run(this.primary, false);
        this.current = facade;
        return facade;
      } catch (e) {
        if (!this.secondary) throw e;
      }
    }
    if (this.secondary) {
      run(this.secondary, true);
      this.current = facade;
      return facade;
    }
    throw auraError("no-audio-output", "이 브라우저에서는 오디오를 재생할 수 없어요.");
  };

  HybridAudioOutput.prototype.stop = function (handle) {
    var h = handle || this.current;
    if (h && typeof h.stop === "function") { try { h.stop(); } catch (e) {} }
    if (this.current === h) this.current = null;
  };

  /* ---------- AuraSpeaker: per-sentence playback + 1-sentence prefetch cache ---------- */

  function AuraSpeaker(opts) {
    var o = opts || {};
    this.tts = o.tts || null;
    this.output = o.output || null;
    this.cache = new Map();
    // key -> { listeners: [], settled: false } : progress listeners for in-flight requests
    this.meta = new Map();
    this.cacheLimit = typeof o.cacheLimit === "number" ? o.cacheLimit : 4;
    this.current = null;
    this._token = 0;
    this.onPlay = typeof o.onPlay === "function" ? o.onPlay : null;
    this.stats = { requests: 0, cacheHits: 0, prefetches: 0 };
  }

  AuraSpeaker.prototype._key = function (text, model) {
    return String(model || "") + "\u0001" + String(text == null ? "" : text);
  };

  AuraSpeaker.prototype.has = function (text, model) {
    return this.cache.has(this._key(text, model));
  };

  AuraSpeaker.prototype.cacheSize = function () { return this.cache.size; };

  AuraSpeaker.prototype._touch = function (key, p) {
    if (this.cache.get(key) === p) {
      this.cache.delete(key);
      this.cache.set(key, p);
    }
  };

  AuraSpeaker.prototype._trim = function () {
    while (this.cache.size > this.cacheLimit) {
      var oldest = this.cache.keys().next();
      if (!oldest || oldest.done) break;
      this.cache.delete(oldest.value);
      this.meta.delete(oldest.value);
    }
  };

  AuraSpeaker.prototype._notify = function (key, info) {
    var m = this.meta.get(key);
    if (!m) return;
    for (var i = 0; i < m.listeners.length; i++) {
      try { m.listeners[i](info); } catch (e) {}
    }
  };

  // Returns a Promise<audio>; in-flight and finished requests are shared via the cache.
  AuraSpeaker.prototype.fetch = function (text, model, onProgress) {
    var key = this._key(text, model);
    var existing = this.cache.get(key);
    if (existing) {
      this.stats.cacheHits++;
      if (typeof onProgress === "function") {
        var m0 = this.meta.get(key);
        if (m0 && !m0.settled) m0.listeners.push(onProgress);
      }
      return existing;
    }
    var self = this;
    if (!this.tts) return Promise.reject(auraError("no-tts", "Deepgram 클라이언트가 없어요."));
    this.stats.requests++;
    var meta = { listeners: typeof onProgress === "function" ? [onProgress] : [], settled: false };
    this.meta.set(key, meta);
    var p = this.tts.synthesize(text, model, function (info) { self._notify(key, info); });
    this.cache.set(key, p);
    p.then(function () {
      meta.settled = true;
      meta.listeners = [];
      self._touch(key, p);
    }, function () {
      // Drop failed requests so the next attempt opens a fresh connection.
      if (self.cache.get(key) === p) self.cache.delete(key);
      self.meta.delete(key);
    });
    this._trim();
    return p;
  };

  AuraSpeaker.prototype.prefetch = function (text, model) {
    if (!this.tts || !text) return null;
    var key = this._key(text, model);
    if (this.cache.has(key)) return this.cache.get(key);
    this.stats.prefetches++;
    var p = this.fetch(text, model);
    // Errors are surfaced (and retried) when that sentence is actually played.
    p.then(function () {}, function () {});
    return p;
  };

  AuraSpeaker.prototype.play = function (text, model, rate, handlers) {
    var self = this;
    var h = handlers || {};
    this.stop();
    var token = ++this._token;
    function emitStage(stage) {
      if (token !== self._token) return;
      if (typeof h.onStage === "function") { try { h.onStage(stage); } catch (e) {} }
    }
    var key = this._key(text, model);
    var cachedMeta = this.cache.has(key) ? this.meta.get(key) : null;
    var alreadyReady = !!(cachedMeta && cachedMeta.settled);
    if (!alreadyReady) emitStage("connecting");
    var p = this.fetch(text, model, function (info) {
      if (token !== self._token) return;
      if (info && info.stage === "receiving") emitStage("receiving");
    });
    if (alreadyReady) emitStage("receiving");
    p.then(function (audio) {
      if (token !== self._token) return;
      try {
        var handle = self.output.play(audio, rate, function () {
          if (token !== self._token) return;
          self.current = null;
          if (typeof h.onEnded === "function") h.onEnded();
        }, function (err) {
          if (token !== self._token) return;
          self.current = null;
          if (typeof h.onError === "function") h.onError(err || auraError("playback", "오디오를 재생하지 못했어요."));
        });
        self.current = handle;
        emitStage("playing");
        if (self.onPlay) { try { self.onPlay({ text: text, model: model, cached: alreadyReady }); } catch (e) {} }
      } catch (e) {
        if (token !== self._token) return;
        self.current = null;
        if (typeof h.onError === "function") h.onError(e || auraError("playback", "오디오를 재생하지 못했어요."));
      }
    }, function (err) {
      if (token !== self._token) return;
      if (typeof h.onError === "function") h.onError(err || auraError("tts", "Deepgram 합성에 실패했어요."));
    });
    return token;
  };

  AuraSpeaker.prototype.stop = function () {
    this._token++;
    if (this.current) {
      var handle = this.current;
      this.current = null;
      try { this.output.stop(handle); } catch (e) {}
    }
  };

  AuraSpeaker.prototype.clearCache = function () {
    this.cache.clear();
    this.meta.clear();
  };

  /* ============================================================
   * 4. Core export
   * ============================================================ */

  var Core = {
    splitSentences: splitSentences,
    parsePlainText: parsePlainText,
    getBlocks: getBlocks,
    buildSentenceList: buildSentenceList,
    wordCount: wordCount,
    articleStats: articleStats,
    articlePlainText: articlePlainText,
    normalizeLang: normalizeLang,
    scoreVoice: scoreVoice,
    voicesForAccent: voicesForAccent,
    exactAccentVoices: exactAccentVoices,
    pickBestVoice: pickBestVoice,
    estimateWaitMs: estimateWaitMs,
    ShadowingEngine: ShadowingEngine,
    AURA2_ENDPOINT: AURA2_ENDPOINT,
    AURA2_SAMPLE_RATE: AURA2_SAMPLE_RATE,
    AURA2_MAX_CHARS: AURA2_MAX_CHARS,
    AURA2_VOICES: AURA2_VOICES,
    auraVoicesForAccent: auraVoicesForAccent,
    defaultAuraVoiceForAccent: defaultAuraVoiceForAccent,
    isAuraVoice: isAuraVoice,
    buildDeepgramSpeakUrl: buildDeepgramSpeakUrl,
    auraError: auraError,
    auraErrorShort: auraErrorShort,
    AURA_ERROR_TEXT: AURA_ERROR_TEXT,
    concatUint8: concatUint8,
    pcm16ToFloat32: pcm16ToFloat32,
    float32ToPcm16: float32ToPcm16,
    pcm16ToWav: pcm16ToWav,
    applyEdgeFade: applyEdgeFade,
    SILENT_WAV_URI: SILENT_WAV_URI,
    mapDeepgramClose: mapDeepgramClose,
    DeepgramTTS: DeepgramTTS,
    WebAudioOutput: WebAudioOutput,
    MediaAudioOutput: MediaAudioOutput,
    HybridAudioOutput: HybridAudioOutput,
    AuraSpeaker: AuraSpeaker
  };

  global.ShadowingCore = Core;
  if (typeof module !== "undefined" && module.exports) module.exports = Core;

  /* ============================================================
   * 5. Browser UI
   * ============================================================ */

  if (typeof document === "undefined") return;

  var ICON_PLAY = '<path d="M8 5.3v13.4L19 12z" fill="currentColor"/>';
  var ICON_PAUSE = '<path d="M7 5h3.8v14H7zM13.2 5H17v14h-3.8z" fill="currentColor"/>';

  var KEYS = {
    custom: "somedayShadowing.v1.customArticles",
    settings: "somedayShadowing.v1.settings",
    progress: "somedayShadowing.v1.progress",
    // Deepgram API 키는 settings와 분리된 별도 키에만 보관한다 (JSON 백업에 절대 포함하지 않음).
    deepgramKey: "somedayShadowing.v1.deepgramKey"
  };

  function readJSON(key, fallback) {
    try {
      var raw = global.localStorage.getItem(key);
      if (!raw) return fallback;
      var parsed = JSON.parse(raw);
      return parsed == null ? fallback : parsed;
    } catch (e) { return fallback; }
  }

  function writeJSON(key, value) {
    try { global.localStorage.setItem(key, JSON.stringify(value)); return true; } catch (e) { return false; }
  }

  function readFileText(file) {
    return new Promise(function (resolve, reject) {
      if (file && typeof file.text === "function") {
        file.text().then(resolve, reject);
        return;
      }
      try {
        var fr = new FileReader();
        fr.onload = function () { resolve(String(fr.result || "")); };
        fr.onerror = function () { reject(fr.error || new Error("read-error")); };
        fr.readAsText(file);
      } catch (e) { reject(e); }
    });
  }

  function initApp() {
    var doc = document;
    var builtin = Array.isArray(global.SOMEDAYTALKS_ARTICLES) ? global.SOMEDAYTALKS_ARTICLES.slice() : [];
    var synth = ("speechSynthesis" in global) ? global.speechSynthesis : null;
    var UtteranceCtor = ("SpeechSynthesisUtterance" in global) ? global.SpeechSynthesisUtterance : null;

    var $ = function (id) { return doc.getElementById(id); };
    var el = {
      articleMeta: $("articleMeta"), articleTitle: $("articleTitle"), articleSubtitle: $("articleSubtitle"),
      firstPlayHint: $("firstPlayHint"), hintClose: $("hintClose"), noTts: $("noTts"),
      reader: $("reader"),
      voiceSelect: $("voiceSelect"), voiceNote: $("voiceNote"), voiceBadge: $("voiceBadge"),
      voiceTip: $("voiceTip"), auraTip: $("auraTip"), voiceSelectRow: $("voiceSelectRow"), auraVoiceRow: $("auraVoiceRow"),
      auraVoiceSelect: $("auraVoiceSelect"), deepgramBox: $("deepgramBox"),
      dgKeyInput: $("dgKeyInput"), dgKeyToggle: $("dgKeyToggle"), dgKeySave: $("dgKeySave"), dgKeyClear: $("dgKeyClear"),
      dgKeyNote: $("dgKeyNote"), dgStatus: $("dgStatus"),
      rateValue: $("rateValue"), rateSlider: $("rateSlider"),
      shadowOptions: $("shadowOptions"), shadowNote: $("shadowNote"),
      phaseLine: $("phaseLine"), waitTrack: $("waitTrack"), waitFill: $("waitFill"),
      btnPrev: $("btnPrev"), btnReplay: $("btnReplay"), btnPlay: $("btnPlay"), btnNext: $("btnNext"),
      playIcon: $("playIcon"), btnPlayLabel: $("btnPlayLabel"),
      btnLibrary: $("btnLibrary"), btnAdd: $("btnAdd"), btnRefresh: $("btnRefresh"),
      sheetBackdrop: $("sheetBackdrop"), librarySheet: $("librarySheet"), sheetClose: $("sheetClose"),
      searchInput: $("searchInput"), articleList: $("articleList"),
      addBox: $("addBox"), addForm: $("addForm"), addTitle: $("addTitle"), addText: $("addText"),
      addFile: $("addFile"), addSubmit: $("addSubmit"), addStatus: $("addStatus"),
      btnExport: $("btnExport"), importFile: $("importFile"), sheetHint: $("sheetHint"),
      btnResetAll: $("btnResetAll")
    };

    /* ---------- state ---------- */
    var DEFAULT_SETTINGS = {
      accent: "en-US", voiceByAccent: {}, rate: 1, mode: "continuous",
      waitSetting: "auto", repeat: 1, currentArticleId: "", hintDismissed: false,
      engine: "os", auraVoiceByAccent: {}
    };

    var savedSettings = readJSON(KEYS.settings, {});
    var settings = Object.assign({}, DEFAULT_SETTINGS, (savedSettings && typeof savedSettings === "object") ? savedSettings : {});
    if (!settings.voiceByAccent || typeof settings.voiceByAccent !== "object") settings.voiceByAccent = {};
    if (settings.accent !== "en-US" && settings.accent !== "en-GB") settings.accent = "en-US";
    if (settings.mode !== "shadow" && settings.mode !== "continuous") settings.mode = "continuous";
    if (settings.engine !== "os" && settings.engine !== "deepgram") settings.engine = "os";
    if (!settings.auraVoiceByAccent || typeof settings.auraVoiceByAccent !== "object") settings.auraVoiceByAccent = {};
    // 어떤 경로로든 settings에 섞여 들어온 비밀값은 즉시 버린다.
    delete settings.deepgramKey; delete settings.deepgramApiKey; delete settings.apiKey; delete settings.token;
    if (!/^(auto|2|4|6|8)$/.test(String(settings.waitSetting))) settings.waitSetting = "auto";
    settings.waitSetting = String(settings.waitSetting);
    var savedRate = Number(settings.rate);
    settings.rate = Number.isFinite(savedRate) ? Math.max(0.5, Math.min(1.8, savedRate)) : 1;

    function repeatFromSetting(v) {
      if (v === "inf" || v === Infinity) return Infinity;
      var n = Math.floor(Number(v));
      return (n >= 1 && n <= 3) ? n : 1;
    }
    function repeatToSetting(v) { return v === Infinity ? "inf" : v; }

    var customArticles = readJSON(KEYS.custom, []);
    if (!Array.isArray(customArticles)) customArticles = [];
    customArticles = customArticles.filter(function (a) {
      return a && typeof a === "object" && typeof a.title === "string" &&
        ((typeof a.text === "string" && a.text.trim()) || (Array.isArray(a.blocks) && a.blocks.length));
    }).map(function (a) {
      return {
        id: String(a.id || ("custom-" + Math.random().toString(36).slice(2, 9))),
        builtin: false,
        title: String(a.title).slice(0, 200),
        subtitle: typeof a.subtitle === "string" ? a.subtitle : "",
        text: typeof a.text === "string" ? a.text : "",
        blocks: Array.isArray(a.blocks) ? a.blocks : undefined,
        createdAt: a.createdAt || new Date().toISOString()
      };
    });

    var progress = readJSON(KEYS.progress, {});
    if (!progress || typeof progress !== "object" || Array.isArray(progress)) progress = {};

    var voiceList = [];
    var sentences = [];
    var currentArticle = null;
    var activeRendered = -1;
    var lastSavedIndex = -1;
    var repeatRowTouched = false;

    /* ---------- helpers ---------- */
    function allArticles() { return builtin.concat(customArticles); }
    function findArticle(id) {
      var list = allArticles();
      for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
      return null;
    }
    function persistSettings() { writeJSON(KEYS.settings, settings); }
    function persistCustom() { writeJSON(KEYS.custom, customArticles); }
    function persistProgress() { writeJSON(KEYS.progress, progress); }

    /* ---------- visible failure reporting (never swallow an error silently) ---------- */
    function showFatalError(err) {
      var msg = "";
      try {
        if (typeof err === "string") msg = err;
        else if (err && err.message) msg = String(err.message);
        else if (err && err.code) msg = String(err.code);
        else msg = String(err || "알 수 없는 오류");
      } catch (e) { msg = "알 수 없는 오류"; }
      if (msg.length > 140) msg = msg.slice(0, 137) + "…";
      try {
        if (el.phaseLine) {
          el.phaseLine.textContent = "오류: " + msg;
          el.phaseLine.classList.remove("is-notice", "is-waiting");
          el.phaseLine.classList.add("is-error");
        }
      } catch (e2) {}
      try {
        if (el.dgStatus) {
          el.dgStatus.textContent = "오류: " + msg;
          el.dgStatus.setAttribute("data-state", "error");
        }
      } catch (e3) {}
    }

    // Wraps a UI handler so an exception shows up on the status line instead of dying silently.
    function guard(name, fn) {
      return function (ev) {
        try { return fn.call(this, ev); }
        catch (err) { showFatalError(name + ": " + ((err && err.message) || err)); }
      };
    }

    /* ---------- v1.3.2: ↻ refresh button (iPhone home-screen PWA has no browser reload) ---------- */
    var REFRESH_OFFLINE_MSG = "오프라인 상태예요. 인터넷 연결 후 다시 눌러 주세요.";
    var REFRESH_CHECKING_MSG = "↻ 최신 버전 확인 중…";
    var refreshing = false;

    function showStatusNotice(msg) {
      if (!el.phaseLine) return;
      el.phaseLine.textContent = msg;
      el.phaseLine.classList.remove("is-waiting", "is-error");
      el.phaseLine.classList.add("is-notice");
    }

    function setRefreshBusy(busy) {
      refreshing = !!busy;
      if (!el.btnRefresh) return;
      el.btnRefresh.disabled = !!busy;
      el.btnRefresh.classList.toggle("is-busy", !!busy);
      el.btnRefresh.setAttribute("aria-busy", busy ? "true" : "false");
    }

    // Never clears localStorage: the Deepgram key, settings, custom articles and progress stay as they are.
    // Online: reg.update() -> activate a waiting worker (SKIP_WAITING) -> reload as soon as it takes over.
    // Offline: no reload; just show a notice on the status line.
    function refreshLatest() {
      if (refreshing) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        showStatusNotice(REFRESH_OFFLINE_MSG);
        return;
      }
      setRefreshBusy(true);
      showStatusNotice(REFRESH_CHECKING_MSG);

      var finished = false;
      var fallbackTimer = null;
      var sw = (typeof navigator !== "undefined") ? navigator.serviceWorker : null;
      var onControllerChange = null;

      var cleanup = function () {
        if (fallbackTimer !== null) {
          try { global.clearTimeout(fallbackTimer); } catch (e) {}
          fallbackTimer = null;
        }
        if (onControllerChange && sw && typeof sw.removeEventListener === "function") {
          try { sw.removeEventListener("controllerchange", onControllerChange); } catch (e2) {}
        }
        onControllerChange = null;
      };
      var reloadNow = function () {
        if (finished) return;
        finished = true;
        cleanup();
        setRefreshBusy(false);
        try {
          global.location.reload();
        } catch (e) {
          showStatusNotice(REFRESH_OFFLINE_MSG);
        }
      };
      var stayOffline = function () {
        if (finished) return;
        finished = true;
        cleanup();
        setRefreshBusy(false);
        showStatusNotice(REFRESH_OFFLINE_MSG);
      };

      if (!sw || typeof sw.getRegistration !== "function") {
        reloadNow();
        return;
      }

      // Reload the moment a new service worker takes over this page.
      onControllerChange = function () { reloadNow(); };
      try {
        if (typeof sw.addEventListener === "function") {
          sw.addEventListener("controllerchange", onControllerChange);
        }
      } catch (e3) {}

      try {
        sw.getRegistration().then(function (reg) {
          if (!reg || typeof reg.update !== "function") { reloadNow(); return; }
          var updating;
          try { updating = reg.update(); }
          catch (e4) { reloadNow(); return; }
          Promise.resolve(updating).then(function () {
            if (finished) return;
            if (reg.waiting && typeof reg.waiting.postMessage === "function") {
              try { reg.waiting.postMessage({ type: "SKIP_WAITING" }); } catch (e5) {}
            }
            if (reg.waiting || reg.installing) {
              // The new worker needs a moment to activate & claim this page;
              // controllerchange reloads sooner when it does.
              fallbackTimer = global.setTimeout(reloadNow, 1200);
            } else {
              reloadNow(); // already running the latest service worker - just reload
            }
          }, function () {
            // The update check could not reach the network: stay on the cached app.
            stayOffline();
          });
        }, function () { reloadNow(); });
      } catch (e6) {
        reloadNow();
      }
    }

    /* ---------- deepgram API key & connection status ---------- */
    var DG_KEY_NOTE_OK = "키는 이 기기 브라우저의 localStorage에만 저장되고 JSON 백업 파일에는 포함되지 않아요. Deepgram WebSocket(wss://api.deepgram.com/v1/speak)으로 문장마다 실시간 합성해 재생하고, 연결에 실패하면 OS TTS로 자동 대체해요.";
    var DG_KEY_NOTE_EMPTY = "아직 Deepgram API 키가 없어요. Deepgram 콘솔에서 발급받은 키를 붙여 넣고 저장하세요. 키는 이 기기 브라우저의 localStorage에만 저장되고 JSON 백업 파일에는 포함되지 않아요.";
    var DG_STATUS_TEXT = {
      none: "Deepgram 키 없음",
      saved: "Deepgram 키 저장됨",
      connecting: "⏳ Deepgram 연결 중…",
      receiving: "🎧 음성 수신 중…",
      ready: "Aura-2 연결됨",
      error: "연결 실패 · OS TTS 대체"
    };

    function readDeepgramKey() {
      try { return String(global.localStorage.getItem(KEYS.deepgramKey) || "").trim(); } catch (e) { return ""; }
    }
    function writeDeepgramKey(key) {
      try {
        if (key) global.localStorage.setItem(KEYS.deepgramKey, key);
        else global.localStorage.removeItem(KEYS.deepgramKey);
        return true;
      } catch (e) { return false; }
    }
    function maskDeepgramKey(key) {
      var k = String(key || "");
      if (!k) return "";
      return "••••" + k.slice(-4);
    }
    function setDgStatus(state, noteText) {
      if (el.dgStatus) {
        var text = DG_STATUS_TEXT[state] || DG_STATUS_TEXT.none;
        if (state === "saved" || state === "ready") {
          var masked = maskDeepgramKey(readDeepgramKey());
          if (masked) text += " · " + masked;
        }
        el.dgStatus.textContent = text;
        el.dgStatus.setAttribute("data-state", state);
      }
      if (el.dgKeyClear) el.dgKeyClear.disabled = !readDeepgramKey();
      if (noteText !== undefined && el.dgKeyNote) el.dgKeyNote.textContent = noteText;
    }
    function refreshDgStatusFromKey() {
      if (readDeepgramKey()) setDgStatus("saved", DG_KEY_NOTE_OK);
      else setDgStatus("none", DG_KEY_NOTE_EMPTY);
    }

    /* ---------- deepgram aura-2 streaming ---------- */
    // v1.3.1: play Aura audio through the <audio> media channel (unlocked by the first tap,
    // plays even with the iPhone ring/silent switch on); Web Audio stays as a fallback.
    var webAudioOutput = new WebAudioOutput();
    var mediaAudioOutput = MediaAudioOutput.supported() ? new MediaAudioOutput() : null;
    var auraOutput = mediaAudioOutput
      ? new HybridAudioOutput(mediaAudioOutput, webAudioOutput)
      : new HybridAudioOutput(webAudioOutput, null);
    var deepgramTTS = new DeepgramTTS({
      apiKey: readDeepgramKey(),
      WebSocket: typeof global.WebSocket === "function" ? global.WebSocket : null,
      schedule: function (fn, ms) { return global.setTimeout(fn, ms); },
      cancel: function (h) { global.clearTimeout(h); },
      timeoutMs: 6000  // no sign of life from Deepgram for 6 s -> visible error + OS TTS fallback
    });
    var auraSpeaker = new AuraSpeaker({
      tts: deepgramTTS,
      output: auraOutput,
      onPlay: function () {
        if (settings.engine === "deepgram" && engine && engine.provider === "aura" && !engine.auraFallback) {
          setDgStatus("ready", DG_KEY_NOTE_OK);
        }
      }
    });

    /* ---------- engine ---------- */
    var engine = new ShadowingEngine({
      synth: synth,
      Utterance: UtteranceCtor,
      aura: auraSpeaker,
      // v1.3.3: 45 ms seam between sentences (see _playIndexLater).
      sentenceGapMs: 45,
      provider: settings.engine === "deepgram" ? "aura" : "os",
      auraModel: resolveAuraModel(),
      schedule: function (fn, ms) { return global.setTimeout(fn, ms); },
      cancelScheduled: function (h) { global.clearTimeout(h); },
      now: function () { return Date.now(); },
      onChange: handleEngineChange,
      onAuraError: function (err) {
        var code = err && err.code;
        if (code === "no-key") setDgStatus("none", (err && err.message) || "Deepgram API 키가 없어요. 발음 패널에서 키를 입력해 주세요.");
        else setDgStatus("error", (err && err.message) || "Deepgram 연결에 실패했어요. OS TTS로 대체해요.");
      },
      onUiError: function (e) {
        showFatalError(e);
      }
    });
    engine.rate = Math.round(settings.rate * 100) / 100;
    engine.accent = settings.accent;
    engine.mode = settings.mode;
    engine.waitSetting = settings.waitSetting;
    engine.repeat = repeatFromSetting(settings.repeat);

    /* ---------- voices ---------- */
    function readVoices() {
      if (!synth || typeof synth.getVoices !== "function") return [];
      try { return Array.prototype.slice.call(synth.getVoices() || []); } catch (e) { return []; }
    }

    function resolveVoice() {
      if (!voiceList.length) return null;
      var uri = settings.voiceByAccent[settings.accent];
      if (uri) {
        for (var i = 0; i < voiceList.length; i++) {
          if (voiceList[i].voiceURI === uri) return voiceList[i];
        }
      }
      return pickBestVoice(voiceList, settings.accent);
    }

    function resolveAuraModel() {
      var saved = settings.auraVoiceByAccent ? settings.auraVoiceByAccent[settings.accent] : "";
      var list = auraVoicesForAccent(settings.accent);
      for (var i = 0; i < list.length; i++) if (list[i].id === saved) return saved;
      return list[0].id;
    }

    function populateAuraSelect() {
      var select = el.auraVoiceSelect;
      if (!select) return;
      select.innerHTML = "";
      var list = auraVoicesForAccent(settings.accent);
      for (var i = 0; i < list.length; i++) {
        var opt = doc.createElement("option");
        opt.value = list[i].id;
        opt.textContent = "Aura-2 " + list[i].name + " · " + list[i].note + " (" + list[i].id + ")";
        select.appendChild(opt);
      }
      select.value = resolveAuraModel();
    }

    function populateVoiceSelect() {
      var select = el.voiceSelect;
      if (!select) return;
      select.innerHTML = "";
      var accentName = settings.accent === "en-GB" ? "UK" : "US";
      var exact = exactAccentVoices(voiceList, settings.accent);
      var list = voicesForAccent(voiceList, settings.accent);
      var best = pickBestVoice(voiceList, settings.accent);

      var autoOpt = doc.createElement("option");
      autoOpt.value = "";
      autoOpt.textContent = best ? ("자동 추천 · " + best.name) : ("자동 추천 (" + accentName + ")");
      select.appendChild(autoOpt);

      var seen = {};
      for (var i = 0; i < list.length; i++) {
        var v = list[i];
        if (seen[v.voiceURI]) continue;
        seen[v.voiceURI] = true;
        var opt = doc.createElement("option");
        opt.value = v.voiceURI;
        opt.textContent = v.name + (v.localService ? "" : " · 온라인") +
          (exact.length && normalizeLang(v.lang) !== normalizeLang(settings.accent) ? " (" + v.lang + ")" : "");
        select.appendChild(opt);
      }

      var savedUri = settings.voiceByAccent[settings.accent] || "";
      var stillThere = !!(savedUri && list.some(function (x) { return x.voiceURI === savedUri; }));
      select.value = stillThere ? savedUri : "";
      // Only prune a saved choice after the device's voice list has actually loaded
      // (iOS Safari returns an empty list at first and fills it via voiceschanged).
      if (voiceList.length && savedUri && !stillThere) {
        delete settings.voiceByAccent[settings.accent];
        persistSettings();
      }

      // voice note
      var note = "";
      if (!synth) {
        note = "이 브라우저에서는 음성 합성을 지원하지 않아요.";
      } else if (!voiceList.length) {
        note = "기기 보이스 목록을 불러오는 중이에요… 잠시 후 자동으로 채워져요.";
      } else if (!exact.length) {
        note = accentName + " 보이스가 이 기기에 아직 없어요. 지금은 다른 영어 보이스로 대신 읽어요. " +
          "iOS Safari는 설정에서 받은 Enhanced/Siri 음성을 웹에 노출하지 않습니다. 자연스러운 AI 음성은 아래 Deepgram Aura-2 키를 입력해 사용하세요.";
      } else if (best && !/enhanced|premium|natural|neural|siri|google/i.test(best.name)) {
        note = "지금은 “" + best.name + "” 기본 음성으로 읽어요. " +
          "iOS Safari는 설정에서 받은 Enhanced/Siri 음성을 웹에 노출하지 않습니다. 자연스러운 AI 음성은 아래 Deepgram Aura-2 키를 입력해 사용하세요.";
      } else if (stillThere) {
        note = "직접 고른 보이스로 읽어요.";
      } else if (best) {
        note = "“" + best.name + "” 보이스로 읽어요. 드롭다운에서 다른 보이스를 고를 수 있어요.";
      }
      if (settings.engine === "deepgram") {
        if (!readDeepgramKey()) {
          note = "Deepgram API 키를 입력하면 Aura-2 보이스로 읽어요. 키가 없으면 OS TTS로 자동 대체돼요.";
        } else {
          var model = resolveAuraModel();
          var vlist = auraVoicesForAccent(settings.accent);
          var vname = model;
          for (var a = 0; a < vlist.length; a++) if (vlist[a].id === model) vname = vlist[a].name + " · " + model;
          note = "Deepgram Aura-2 보이스 “" + vname + "”(" + accentName + ")로 문장마다 실시간 합성해요.";
        }
      }
      el.voiceNote.textContent = note;
      syncVoiceSource();
    }

    function syncVoiceSource() {
      var aura = settings.engine === "deepgram";
      if (el.voiceBadge) {
        el.voiceBadge.textContent = aura ? "Deepgram Aura-2 (실시간 AI)" : "OS TTS (기기 음성)";
        el.voiceBadge.setAttribute("data-source", aura ? "aura" : "tts");
        el.voiceBadge.classList.toggle("is-ai", aura);
      }
      if (el.voiceSelect) el.voiceSelect.disabled = aura || !synth || !UtteranceCtor;
      if (el.voiceSelectRow) el.voiceSelectRow.hidden = aura;
      if (el.auraVoiceRow) el.auraVoiceRow.hidden = !aura;
      if (el.voiceTip) el.voiceTip.hidden = aura;
      if (el.auraTip) el.auraTip.hidden = !aura;
      if (el.deepgramBox) el.deepgramBox.classList.toggle("is-active", aura);
    }

    function refreshVoices() {
      voiceList = readVoices();
      populateVoiceSelect();
      // keep the engine in sync without interrupting an utterance mid-sentence
      engine.accent = settings.accent;
      engine.voice = resolveVoice();
    }

    /* ---------- rendering ---------- */
    function renderArticle(article) {
      el.articleTitle.textContent = article.title || "제목 없는 기사";
      var sub = (article.subtitle || "").trim();
      el.articleSubtitle.textContent = sub;
      el.articleSubtitle.hidden = !sub;
      var stats = articleStats(article);
      el.articleMeta.textContent = (article.builtin ? "기본 기사" : "내 기사") + " · " + stats.sentences + "문장 · " + stats.words + "단어" +
        (article.source ? " · " + article.source : "");

      el.reader.innerHTML = "";
      var blocks = getBlocks(article);
      var idx = 0;
      for (var bi = 0; bi < blocks.length; bi++) {
        var block = blocks[bi];
        var parts = splitSentences(block.text);
        if (!parts.length) continue;
        var host;
        if (block.type === "h") { host = doc.createElement("h2"); host.className = "sec-head"; }
        else if (block.type === "li") { host = doc.createElement("p"); host.className = "para li"; }
        else { host = doc.createElement("p"); host.className = "para"; }
        for (var si = 0; si < parts.length; si++) {
          var span = doc.createElement("span");
          span.className = "sent";
          span.setAttribute("data-idx", String(idx));
          span.setAttribute("role", "button");
          span.setAttribute("tabindex", "0");
          span.textContent = parts[si];
          host.appendChild(span);
          if (si < parts.length - 1) host.appendChild(doc.createTextNode(" "));
          idx++;
        }
        el.reader.appendChild(host);
      }
      activeRendered = -1;
      el.reader.scrollTop = 0;
    }

    function scrollToSentence(node) {
      if (!node) return;
      var top = node.offsetTop - el.reader.clientHeight / 2 + node.offsetHeight / 2;
      var target = Math.max(0, top);
      if (typeof el.reader.scrollTo === "function") {
        try { el.reader.scrollTo({ top: target, behavior: "smooth" }); } catch (e) { el.reader.scrollTop = target; }
      } else {
        el.reader.scrollTop = target;
      }
    }

    function setActiveSentence(idx, waiting, forceScroll) {
      var spans = el.reader.querySelectorAll(".sent");
      if (activeRendered === idx && !forceScroll) {
        // only refresh the waiting tint
        for (var w = 0; w < spans.length; w++) {
          if (Number(spans[w].getAttribute("data-idx")) === idx) spans[w].classList.toggle("waiting", !!waiting);
        }
        return;
      }
      for (var i = 0; i < spans.length; i++) {
        var n = Number(spans[i].getAttribute("data-idx"));
        spans[i].classList.toggle("active", n === idx);
        spans[i].classList.toggle("done", n < idx);
        spans[i].classList.toggle("waiting", waiting && n === idx);
      }
      activeRendered = idx;
      var active = null;
      for (var j = 0; j < spans.length; j++) {
        if (Number(spans[j].getAttribute("data-idx")) === idx) { active = spans[j]; break; }
      }
      scrollToSentence(active);
    }

    /* ---------- settings → UI ---------- */
    function applyPrefsToUI() {
      var accentBtns = doc.querySelectorAll("[data-accent]");
      for (var i = 0; i < accentBtns.length; i++) {
        var on = accentBtns[i].getAttribute("data-accent") === settings.accent;
        accentBtns[i].classList.toggle("on", on);
        accentBtns[i].setAttribute("aria-pressed", on ? "true" : "false");
      }
      var engineBtns = doc.querySelectorAll("[data-engine]");
      for (var g = 0; g < engineBtns.length; g++) {
        var gon = (engineBtns[g].getAttribute("data-engine") === "deepgram") === (settings.engine === "deepgram");
        engineBtns[g].classList.toggle("on", gon);
        engineBtns[g].setAttribute("aria-pressed", gon ? "true" : "false");
      }
      var rateBtns = doc.querySelectorAll("[data-rate]");
      for (var r = 0; r < rateBtns.length; r++) {
        var rv = Number(rateBtns[r].getAttribute("data-rate"));
        rateBtns[r].classList.toggle("on", Math.abs(rv - engine.rate) < 0.001);
      }
      el.rateSlider.value = String(engine.rate);
      el.rateValue.textContent = engine.rate.toFixed(2) + "×";

      var modeBtns = doc.querySelectorAll("[data-mode]");
      for (var m = 0; m < modeBtns.length; m++) {
        var mon = modeBtns[m].getAttribute("data-mode") === engine.mode;
        modeBtns[m].classList.toggle("on", mon);
        modeBtns[m].setAttribute("aria-pressed", mon ? "true" : "false");
      }
      el.shadowOptions.classList.toggle("is-dim", engine.mode !== "shadow");
      el.shadowNote.textContent = engine.mode === "shadow"
        ? "한 문장을 읽고 따라 말할 시간만큼 멈췄다가 다음 문장으로 넘어가요. 대기 중에도 다시 듣기·다음으로 바로 조작할 수 있어요."
        : "지금은 연속 읽기예요. 문장 반복은 그대로 적용되고, 따라 말하기 대기는 쉐도잉 모드에서 적용돼요.";

      var waitBtns = doc.querySelectorAll("[data-wait]");
      for (var w = 0; w < waitBtns.length; w++) {
        waitBtns[w].classList.toggle("on", waitBtns[w].getAttribute("data-wait") === String(engine.waitSetting));
      }
      var repBtns = doc.querySelectorAll("[data-repeat]");
      for (var p = 0; p < repBtns.length; p++) {
        var raw = repBtns[p].getAttribute("data-repeat");
        var val = raw === "inf" ? Infinity : Number(raw);
        repBtns[p].classList.toggle("on", val === engine.repeat);
      }
      el.firstPlayHint.hidden = !!settings.hintDismissed;
      populateAuraSelect();
      populateVoiceSelect();
    }

    /* ---------- engine → UI ---------- */
    function repeatTag(snap) {
      if (snap.repeat === 1) return "";
      if (snap.repeat === Infinity) return " · 반복 " + Math.max(1, snap.repeatDone + 1) + "회째";
      return " · " + Math.min(snap.repeatDone + 1, snap.repeat) + "/" + snap.repeat + "회";
    }

    function handleEngineChange(snap) {
      var idx = snap.index;
      var total = snap.total;

      var speakingOrWaiting = snap.state === "speaking" || snap.state === "waiting";
      el.btnPlay.setAttribute("data-state", snap.state);
      el.btnPlay.setAttribute("aria-label", speakingOrWaiting ? "일시정지" : "재생");
      el.btnPlayLabel.textContent = snap.state === "waiting" ? "대기 중" : (snap.state === "speaking" ? "일시정지" : "재생");
      el.playIcon.innerHTML = speakingOrWaiting ? ICON_PAUSE : ICON_PLAY;

      el.btnPrev.disabled = !total || idx <= 0;
      el.btnNext.disabled = !total || (idx >= total - 1 && !speakingOrWaiting);
      el.btnReplay.disabled = !total;

      var phase;
      if (!total) phase = "문장이 없어요";
      else if (snap.state === "waiting") phase = "따라 말하기 · " + (Math.max(0, snap.remainingMs) / 1000).toFixed(1) + "초 남음";
      else if (snap.state === "speaking") {
        if (snap.engine === "aura" && !snap.auraFallback) {
          if (snap.stage === "connecting") phase = "⏳ Deepgram 연결 중… · " + (idx + 1) + " / " + total + repeatTag(snap);
          else if (snap.stage === "receiving") phase = "🎧 음성 수신 중… · " + (idx + 1) + " / " + total + repeatTag(snap);
          else phase = (idx + 1) + " / " + total + " · Aura-2 재생 중" + repeatTag(snap);
        } else if (snap.engine === "aura" && snap.auraFallback) {
          phase = (idx + 1) + " / " + total + " · 재생 중 · OS TTS 대체" +
            (snap.errorMessage ? " · 오류: " + snap.errorMessage : "") + repeatTag(snap);
        } else {
          phase = (idx + 1) + " / " + total + " · 재생 중" + repeatTag(snap);
        }
      }
      else if (snap.state === "paused") phase = (idx + 1) + " / " + total + " · 일시정지";
      else if (snap.errorMessage && (snap.error === "os-no-start" || snap.error === "ui")) {
        phase = "오류: " + snap.errorMessage + (total ? " · " + (idx + 1) + " / " + total : "");
      }
      else phase = snap.finished ? "마지막 문장까지 끝났어요 · 재생을 누르면 처음부터" : (idx + 1) + " / " + total + " · 멈춤";
      el.phaseLine.textContent = phase;
      el.phaseLine.classList.remove("is-notice");
      el.phaseLine.classList.toggle("is-waiting", snap.state === "waiting");
      el.phaseLine.classList.toggle("is-error", !!snap.errorMessage && (snap.auraFallback || snap.state === "idle"));

      // keep the Deepgram badge in step with the live stage (visible even when the panel is
      // scrolled out of view, because the phase line above repeats it)
      if (snap.engine === "aura" && snap.state === "speaking" && !snap.auraFallback) {
        if (snap.stage === "receiving") setDgStatus("receiving");
        else if (snap.stage === "playing") setDgStatus("ready");
        else setDgStatus("connecting");
      }

      if (snap.state === "waiting" && snap.waitTotal > 0) {
        el.waitTrack.hidden = false;
        var pct = Math.max(0, Math.min(100, (snap.remainingMs / snap.waitTotal) * 100));
        el.waitFill.style.width = pct.toFixed(1) + "%";
      } else {
        el.waitTrack.hidden = true;
      }

      if (total) setActiveSentence(idx, snap.state === "waiting", false);

      if (currentArticle && idx !== lastSavedIndex) {
        lastSavedIndex = idx;
        progress[currentArticle.id] = idx;
        persistProgress();
      }
    }

    /* ---------- article switching ---------- */
    function openArticle(id, opts) {
      var article = findArticle(id);
      if (!article) article = builtin[0] || null;
      if (!article) return;
      currentArticle = article;
      settings.currentArticleId = article.id;
      persistSettings();
      sentences = buildSentenceList(article);
      renderArticle(article);
      var start = 0;
      if (!(opts && opts.fromTop)) {
        var saved = progress[article.id];
        if (typeof saved === "number" && Number.isInteger(saved) && saved >= 0 && saved < sentences.length) start = saved;
      }
      lastSavedIndex = -1;
      engine.load(sentences, start);
      if (auraSpeaker) auraSpeaker.clearCache();
      applyPrefsToUI();
    }

    /* ---------- library sheet ---------- */
    function openSheet(focusAdd) {
      el.librarySheet.hidden = false;
      el.sheetBackdrop.hidden = false;
      doc.body.style.overflow = "hidden";
      if (focusAdd) {
        el.addBox.open = true;
        el.sheetHint.textContent = "";
        try { el.addTitle.focus({ preventScroll: true }); } catch (e) {}
      }
      renderLibrary();
    }

    function closeSheet() {
      el.librarySheet.hidden = true;
      el.sheetBackdrop.hidden = true;
      doc.body.style.overflow = "";
    }

    function makeArticleRow(article) {
      var stats = articleStats(article);
      var row = doc.createElement("div");
      row.className = "article-row" + (article.id === settings.currentArticleId ? " current" : "");
      row.setAttribute("data-id", article.id);

      var openBtn = doc.createElement("button");
      openBtn.type = "button";
      openBtn.className = "article-open";
      var titleEl = doc.createElement("span");
      titleEl.className = "a-title";
      titleEl.textContent = article.title;
      var metaEl = doc.createElement("span");
      metaEl.className = "a-meta";
      metaEl.textContent = (article.builtin ? "기본" : "내 기사") + " · " + stats.sentences + "문장 · " + stats.words + "단어" +
        (article.id === settings.currentArticleId ? " · 지금 보는 중" : "");
      openBtn.appendChild(titleEl);
      openBtn.appendChild(metaEl);
      openBtn.addEventListener("click", function () {
        openArticle(article.id);
        closeSheet();
      });
      row.appendChild(openBtn);

      var resetBtn = doc.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "article-reset";
      resetBtn.setAttribute("aria-label", article.title + " 초기화");
      resetBtn.textContent = "초기화";
      resetBtn.addEventListener("click", function () { resetArticle(article.id); });
      row.appendChild(resetBtn);

      if (!article.builtin) {
        var delBtn = doc.createElement("button");
        delBtn.type = "button";
        delBtn.className = "article-del";
        delBtn.setAttribute("aria-label", article.title + " 삭제");
        delBtn.textContent = "삭제";
        delBtn.addEventListener("click", function () { deleteCustom(article.id); });
        row.appendChild(delBtn);
      }
      return row;
    }

    function renderLibrary() {
      var q = String(el.searchInput.value || "").trim().toLowerCase();
      var list = allArticles().filter(function (a) {
        if (!q) return true;
        var hay = (a.title + " " + (a.subtitle || "") + " " + articlePlainText(a)).toLowerCase();
        return hay.indexOf(q) !== -1;
      });
      el.articleList.innerHTML = "";
      if (!list.length) {
        var empty = doc.createElement("p");
        empty.className = "empty";
        empty.textContent = q ? "‘" + el.searchInput.value.trim() + "’ 검색 결과가 없어요." : "기사가 없어요. 새 기사를 추가해 보세요.";
        el.articleList.appendChild(empty);
        return;
      }
      for (var i = 0; i < list.length; i++) el.articleList.appendChild(makeArticleRow(list[i]));
    }

    function deleteCustom(id) {
      var target = null;
      for (var i = 0; i < customArticles.length; i++) if (customArticles[i].id === id) target = customArticles[i];
      if (!target) return;
      if (!global.confirm('"' + target.title + '" 기사를 삭제할까요?')) return;
      if (auraSpeaker) auraSpeaker.clearCache();
      customArticles = customArticles.filter(function (a) { return a.id !== id; });
      persistCustom();
      delete progress[id];
      persistProgress();
      if (currentArticle && currentArticle.id === id) openArticle(builtin[0] ? builtin[0].id : (customArticles[0] && customArticles[0].id), { fromTop: true });
      renderLibrary();
      el.sheetHint.textContent = "기사를 삭제했어요.";
    }

    // 기사 초기화: 그 기사의 따라 말하기 위치(진행률)를 지운다
    function resetArticle(id) {
      var article = findArticle(id);
      if (!article) return;
      if (!global.confirm('"' + article.title + '" 기사를 초기화할까요?\n\n· 따라 말하기 위치(진행률) 삭제')) return;
      if (auraSpeaker) auraSpeaker.clearCache();
      delete progress[id];
      persistProgress();
      if (currentArticle && currentArticle.id === id) {
        openArticle(id, { fromTop: true });
      }
      el.sheetHint.textContent = '“' + article.title + '” 기사를 초기화했어요.';
      renderLibrary();
    }

    // 전체 초기화: 내 기사 전체 비우기 + 모든 진행률 삭제
    function resetAllArticles() {
      if (!global.confirm('전체 초기화할까요?\n\n· 내 기사 모두 삭제\n· 모든 기사의 따라 말하기 위치 삭제')) return;
      if (auraSpeaker) auraSpeaker.clearCache();
      customArticles = [];
      persistCustom();
      progress = {};
      persistProgress();
      var first = builtin[0] || customArticles[0];
      if (first) openArticle(first.id, { fromTop: true });
      renderLibrary();
      el.sheetHint.textContent = "전체 초기화했어요 · 기사·진행률 삭제됨.";
    }

    function addArticleFromForm() {
      var title = String(el.addTitle.value || "").trim().slice(0, 200);
      var text = String(el.addText.value || "").replace(/\r\n?/g, "\n").trim();
      if (!text) {
        el.addStatus.textContent = "영어 본문을 붙여넣거나 .txt / .md 파일을 올려 주세요.";
        try { el.addText.focus(); } catch (e) {}
        return;
      }
      var blocks = parsePlainText(text);
      var list = buildSentenceList({ blocks: blocks });
      if (!list.length) {
        el.addStatus.textContent = "본문에서 문장을 찾지 못했어요. 영어 본문을 다시 확인해 주세요.";
        return;
      }
      if (!title) {
        var first = list[0].text.replace(/^[#\s]+/, "");
        title = first.length > 60 ? first.slice(0, 57) + "…" : first;
      }
      var article = {
        id: "custom-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
        builtin: false,
        title: title,
        subtitle: "",
        text: text,
        createdAt: new Date().toISOString()
      };
      customArticles.unshift(article);
      persistCustom();
      el.addForm.reset();
      el.addStatus.textContent = "";
      el.sheetHint.textContent = '“' + title + '” 기사를 추가했어요 · ' + list.length + "문장";
      openArticle(article.id, { fromTop: true });
      closeSheet();
    }

    function handleAddFile() {
      var file = el.addFile.files && el.addFile.files[0];
      if (!file) return;
      readFileText(file).then(function (text) {
        el.addText.value = text;
        if (!String(el.addTitle.value || "").trim()) {
          var md = text.match(/^\s*#\s+(.+)$/m);
          var base = file.name.replace(/\.(txt|md|markdown)$/i, "");
          el.addTitle.value = (md ? md[1].trim() : base).slice(0, 200);
        }
        var count = buildSentenceList({ text: text }).length;
        el.addStatus.textContent = "파일에서 " + text.length.toLocaleString() + "글자 · " + count + "문장을 불러왔어요. 제목을 확인하고 ‘기사 추가’를 눌러 주세요.";
      }, function () {
        el.addStatus.textContent = "파일을 읽지 못했어요. 다른 파일로 다시 시도해 주세요.";
      }).then(function () { el.addFile.value = ""; });
    }

    // 백업에는 비밀값(API 키·토큰 등)을 절대 넣지 않는다.
    function stripSecretFields(obj) {
      var out = {};
      if (!obj || typeof obj !== "object") return out;
      for (var k in obj) {
        if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
        if (/key|token|secret|password/i.test(k)) continue;
        out[k] = obj[k];
      }
      return out;
    }

    function buildBackupSettings() {
      // Deepgram API 키는 settings가 아니라 별도 localStorage 키에만 있으므로 여기에도 없다.
      return stripSecretFields(Object.assign({}, settings, {
        repeat: repeatToSetting(engine.repeat), rate: engine.rate, accent: settings.accent,
        mode: engine.mode, waitSetting: engine.waitSetting,
        engine: settings.engine, auraVoiceByAccent: settings.auraVoiceByAccent
      }));
    }

    function exportBackup() {
      var payload = {
        app: "somedaytalks-shadowing",
        version: 1,
        exportedAt: new Date().toISOString(),
        settings: buildBackupSettings(),
        articles: customArticles
      };
      try {
        var blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        var url = URL.createObjectURL(blob);
        var d = new Date();
        var pad = function (n) { return (n < 10 ? "0" : "") + n; };
        var a = doc.createElement("a");
        a.href = url;
        a.download = "somedaytalks-shadowing-backup-" + d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate()) + ".json";
        doc.body.appendChild(a);
        a.click();
        a.remove();
        global.setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        el.sheetHint.textContent = "내 기사 " + customArticles.length + "개와 설정을 JSON으로 백업했어요. (Deepgram API 키는 포함되지 않아요.)";
      } catch (e) {
        el.sheetHint.textContent = "백업 파일을 만들지 못했어요.";
      }
    }

    function applyImportedSettings(s) {
      if (!s || typeof s !== "object") return;
      if (s.accent === "en-US" || s.accent === "en-GB") settings.accent = s.accent;
      if (s.voiceByAccent && typeof s.voiceByAccent === "object") settings.voiceByAccent = s.voiceByAccent;
      var r = Number(s.rate);
      if (Number.isFinite(r)) settings.rate = Math.max(0.5, Math.min(1.8, r));
      if (s.mode === "shadow" || s.mode === "continuous") settings.mode = s.mode;
      if (/^(auto|2|4|6|8)$/.test(String(s.waitSetting))) settings.waitSetting = String(s.waitSetting);
      settings.repeat = s.repeat === "inf" ? "inf" : repeatToSetting(repeatFromSetting(s.repeat));
      if (s.engine === "os" || s.engine === "deepgram") settings.engine = s.engine;
      if (s.auraVoiceByAccent && typeof s.auraVoiceByAccent === "object") {
        var nextAura = {};
        if (typeof s.auraVoiceByAccent["en-US"] === "string" && isAuraVoice(s.auraVoiceByAccent["en-US"], "en-US")) nextAura["en-US"] = s.auraVoiceByAccent["en-US"];
        if (typeof s.auraVoiceByAccent["en-GB"] === "string" && isAuraVoice(s.auraVoiceByAccent["en-GB"], "en-GB")) nextAura["en-GB"] = s.auraVoiceByAccent["en-GB"];
        settings.auraVoiceByAccent = nextAura;
      }
      // Deepgram API 키는 백업에서 읽지 않는다 (이 기기의 localStorage에만 보관).
      persistSettings();
      engine.rate = Math.round(settings.rate * 100) / 100;
      engine.mode = settings.mode;
      engine.waitSetting = settings.waitSetting;
      engine.repeat = repeatFromSetting(settings.repeat);
      engine.setAuraModel(resolveAuraModel());
      engine.setVoiceProfile(settings.accent, resolveVoice(), resolveAuraModel());
      engine.setProvider(settings.engine === "deepgram" ? "aura" : "os");
      refreshDgStatusFromKey();
      applyPrefsToUI();
    }

    function handleImportFile() {
      var file = el.importFile.files && el.importFile.files[0];
      if (!file) return;
      readFileText(file).then(function (raw) {
        var data;
        try { data = JSON.parse(raw); } catch (e) { throw new Error("json"); }
        var incoming = Array.isArray(data) ? data : (data && Array.isArray(data.articles) ? data.articles : null);
        if (!incoming) throw new Error("format");
        var added = 0, skipped = 0;
        var normalized = [];
        for (var i = 0; i < incoming.length; i++) {
          var item = incoming[i];
          if (!item || typeof item !== "object") { skipped++; continue; }
          var text = typeof item.text === "string" ? item.text : "";
          var blocks = Array.isArray(item.blocks) ? item.blocks.filter(function (b) { return b && typeof b.text === "string" && b.text.trim(); }) : null;
          if (!text.trim() && !(blocks && blocks.length)) { skipped++; continue; }
          var title = String(item.title || "가져온 기사").trim().slice(0, 200) || "가져온 기사";
          if (!text.trim() && blocks) text = blocks.map(function (b) { return b.text; }).join("\n\n");
          var dup = allArticles().some(function (a) {
            return (a.id && item.id && a.id === item.id) || (a.title === title && (a.text || "").trim() === text.trim());
          });
          if (dup) { skipped++; continue; }
          var art = {
            id: "custom-" + Date.now().toString(36) + "-" + i + "-" + Math.random().toString(36).slice(2, 5),
            builtin: false, title: title, subtitle: typeof item.subtitle === "string" ? item.subtitle : "",
            text: text, createdAt: new Date().toISOString()
          };
          if (blocks) art.blocks = blocks;
          if (!buildSentenceList(art).length) { skipped++; continue; }
          normalized.push(art);
          added++;
        }
        if (normalized.length) {
          customArticles = normalized.concat(customArticles);
          persistCustom();
        }
        if (data && data.settings) applyImportedSettings(data.settings);
        renderLibrary();
        el.sheetHint.textContent = "기사 " + added + "개를 불러왔어요" + (skipped ? " (이미 있거나 빈 항목 " + skipped + "개는 건너뜀)" : "") + ".";
      }).catch(function () {
        el.sheetHint.textContent = "불러오지 못했어요. 이 앱에서 저장한 JSON 백업인지 확인해 주세요.";
      }).then(function () { el.importFile.value = ""; });
    }

    /* ---------- event wiring ---------- */
    function bind() {
      // accent toggle
      var accentBtns = doc.querySelectorAll("[data-accent]");
      for (var i = 0; i < accentBtns.length; i++) {
        accentBtns[i].addEventListener("click", function () {
          var accent = this.getAttribute("data-accent");
          if (accent !== "en-US" && accent !== "en-GB") return;
          settings.accent = accent;
          persistSettings();
          engine.setVoiceProfile(settings.accent, resolveVoice(), resolveAuraModel());
          applyPrefsToUI();
        });
      }

      // engine toggle: OS TTS <-> Deepgram Aura-2
      var engineBtns = doc.querySelectorAll("[data-engine]");
      for (var g = 0; g < engineBtns.length; g++) {
        engineBtns[g].addEventListener("click", function () {
          var next = this.getAttribute("data-engine") === "deepgram" ? "deepgram" : "os";
          if (settings.engine === next) return;
          settings.engine = next;
          persistSettings();
          engine.setAuraModel(resolveAuraModel());
          engine.setProvider(next === "deepgram" ? "aura" : "os");
          refreshDgStatusFromKey();
          applyPrefsToUI();
        });
      }

      // Deepgram API key: saved only to localStorage (somedayShadowing.v1.deepgramKey)
      function saveDeepgramKey() {
        var raw = String((el.dgKeyInput && el.dgKeyInput.value) || "").trim();
        if (!raw) {
          setDgStatus(readDeepgramKey() ? "saved" : "none", "붙여 넣은 키가 비어 있어요. Deepgram 콘솔에서 발급받은 API 키를 입력해 주세요.");
          return;
        }
        if (/\s/.test(raw)) {
          setDgStatus(readDeepgramKey() ? "saved" : "none", "키에 공백이 들어 있어요. Deepgram API 키를 다시 확인해 주세요.");
          return;
        }
        if (!writeDeepgramKey(raw)) {
          setDgStatus(readDeepgramKey() ? "saved" : "none", "키를 저장하지 못했어요. 브라우저 저장 공간을 확인해 주세요.");
          return;
        }
        el.dgKeyInput.value = "";
        deepgramTTS.setApiKey(raw);
        engine.resetAura();
        auraSpeaker.clearCache();
        setDgStatus("saved", DG_KEY_NOTE_OK);
        applyPrefsToUI();
      }
      if (el.dgKeySave) el.dgKeySave.addEventListener("click", saveDeepgramKey);
      if (el.dgKeyInput) el.dgKeyInput.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") { ev.preventDefault(); saveDeepgramKey(); }
      });
      if (el.dgKeyClear) el.dgKeyClear.addEventListener("click", function () {
        writeDeepgramKey("");
        if (el.dgKeyInput) el.dgKeyInput.value = "";
        deepgramTTS.setApiKey("");
        engine.resetAura();
        auraSpeaker.clearCache();
        setDgStatus("none", DG_KEY_NOTE_EMPTY);
        applyPrefsToUI();
      });
      if (el.dgKeyToggle) el.dgKeyToggle.addEventListener("click", function () {
        var inp = el.dgKeyInput;
        if (!inp) return;
        var cur = String((inp.getAttribute && inp.getAttribute("type")) || inp.type || "password");
        var next = cur === "password" ? "text" : "password";
        inp.type = next;
        if (inp.setAttribute) inp.setAttribute("type", next);
        el.dgKeyToggle.setAttribute("aria-pressed", next === "text" ? "true" : "false");
        el.dgKeyToggle.textContent = next === "text" ? "숨기기" : "보기";
      });
      if (el.auraVoiceSelect) el.auraVoiceSelect.addEventListener("change", function () {
        var model = el.auraVoiceSelect.value;
        if (!isAuraVoice(model, settings.accent)) model = defaultAuraVoiceForAccent(settings.accent);
        settings.auraVoiceByAccent[settings.accent] = model;
        persistSettings();
        engine.setAuraModel(model);
        applyPrefsToUI();
      });

      el.voiceSelect.addEventListener("change", function () {
        var uri = el.voiceSelect.value;
        if (uri) settings.voiceByAccent[settings.accent] = uri;
        else delete settings.voiceByAccent[settings.accent];
        persistSettings();
        engine.setVoice(settings.accent, resolveVoice());
        refreshVoices();
      });

      // speed
      function setRate(r) {
        engine.setRate(r);
        settings.rate = engine.rate;
        persistSettings();
        applyPrefsToUI();
      }
      var rateBtns = doc.querySelectorAll("[data-rate]");
      for (var r = 0; r < rateBtns.length; r++) {
        rateBtns[r].addEventListener("click", function () { setRate(Number(this.getAttribute("data-rate"))); });
      }
      el.rateSlider.addEventListener("input", function () { setRate(Number(el.rateSlider.value)); });
      el.rateSlider.addEventListener("change", function () { setRate(Number(el.rateSlider.value)); });

      // mode
      var modeBtns = doc.querySelectorAll("[data-mode]");
      for (var m = 0; m < modeBtns.length; m++) {
        modeBtns[m].addEventListener("click", function () {
          engine.setMode(this.getAttribute("data-mode"));
          settings.mode = engine.mode;
          persistSettings();
          applyPrefsToUI();
        });
      }

      var waitBtns = doc.querySelectorAll("[data-wait]");
      for (var w = 0; w < waitBtns.length; w++) {
        waitBtns[w].addEventListener("click", function () {
          engine.setWaitSetting(this.getAttribute("data-wait"));
          settings.waitSetting = engine.waitSetting;
          persistSettings();
          applyPrefsToUI();
        });
      }

      var repBtns = doc.querySelectorAll("[data-repeat]");
      for (var p = 0; p < repBtns.length; p++) {
        repBtns[p].addEventListener("click", function () {
          var raw = this.getAttribute("data-repeat");
          engine.setRepeat(raw === "inf" ? Infinity : Number(raw));
          settings.repeat = repeatToSetting(engine.repeat);
          persistSettings();
          applyPrefsToUI();
        });
      }

      // transport (unlock the audio channel inside the tap gesture for iOS Safari)
      function maybeUnlock() {
        if (engine.provider === "aura" && !engine.auraFallback) auraOutput.unlock();
      }
      el.btnPlay.addEventListener("click", guard("재생", function () { maybeUnlock(); engine.toggle(); }));
      el.btnReplay.addEventListener("click", guard("다시 듣기", function () { maybeUnlock(); engine.replay(); }));
      el.btnPrev.addEventListener("click", guard("이전", function () { maybeUnlock(); engine.step(-1); }));
      el.btnNext.addEventListener("click", guard("다음", function () { maybeUnlock(); engine.step(1); }));

      // tap a sentence to jump & play
      el.reader.addEventListener("click", guard("문장 이동", function (ev) {
        var node = ev.target && ev.target.closest ? ev.target.closest(".sent") : null;
        if (!node) return;
        maybeUnlock();
        engine.jump(Number(node.getAttribute("data-idx")));
      }));
      el.reader.addEventListener("keydown", guard("문장 이동", function (ev) {
        if (ev.key !== "Enter" && ev.key !== " ") return;
        var node = ev.target && ev.target.closest ? ev.target.closest(".sent") : null;
        if (!node) return;
        ev.preventDefault();
        maybeUnlock();
        engine.jump(Number(node.getAttribute("data-idx")));
      }));

      // hint
      el.hintClose.addEventListener("click", function () {
        settings.hintDismissed = true;
        persistSettings();
        el.firstPlayHint.hidden = true;
      });

      // sheet
      el.btnLibrary.addEventListener("click", function () { openSheet(false); });
      el.btnAdd.addEventListener("click", function () { openSheet(true); });
      if (el.btnRefresh) el.btnRefresh.addEventListener("click", guard("새로고침", refreshLatest));
      el.sheetClose.addEventListener("click", closeSheet);
      el.sheetBackdrop.addEventListener("click", closeSheet);
      el.searchInput.addEventListener("input", renderLibrary);
      el.addForm.addEventListener("submit", function (ev) { ev.preventDefault(); addArticleFromForm(); });
      el.addFile.addEventListener("change", handleAddFile);
      el.btnExport.addEventListener("click", exportBackup);
      el.importFile.addEventListener("change", handleImportFile);
      if (el.btnResetAll) el.btnResetAll.addEventListener("click", resetAllArticles);

      doc.addEventListener("keydown", guard("키보드", function (ev) {
        if (ev.key === "Escape" && !el.librarySheet.hidden) { closeSheet(); return; }
        var tag = (ev.target && ev.target.tagName || "").toLowerCase();
        if (tag === "input" || tag === "textarea" || tag === "select" || ev.metaKey || ev.ctrlKey || ev.altKey) return;
        if (!el.librarySheet.hidden) return;
        if (ev.key === " ") { ev.preventDefault(); maybeUnlock(); engine.toggle(); }
        else if (ev.key === "ArrowRight") { ev.preventDefault(); maybeUnlock(); engine.step(1); }
        else if (ev.key === "ArrowLeft") { ev.preventDefault(); maybeUnlock(); engine.step(-1); }
        else if (ev.key === "r" || ev.key === "R") { maybeUnlock(); engine.replay(); }
      }));

      global.addEventListener("pagehide", function () {
        try { engine.pause(); } catch (e) {}
      });
    }

    /* ---------- boot ---------- */
    function boot() {
      if (!synth || !UtteranceCtor) {
        el.noTts.hidden = false;
      }
      bind();

      // voices (iOS Safari fills the list asynchronously)
      refreshVoices();
      if (synth) {
        if (typeof synth.addEventListener === "function") {
          synth.addEventListener("voiceschanged", function () { refreshVoices(); });
        }
        synth.onvoiceschanged = function () { refreshVoices(); };
        [150, 500, 1200, 2500, 5000].forEach(function (ms) {
          global.setTimeout(function () { if (!voiceList.length || readVoices().length !== voiceList.length) refreshVoices(); }, ms);
        });
      }

      // open article
      var wanted = settings.currentArticleId || (builtin[0] && builtin[0].id) || (customArticles[0] && customArticles[0].id);
      openArticle(wanted);
      refreshDgStatusFromKey();
      applyPrefsToUI();

      // service worker (scope ./ within /shadowing/): reload once a newer worker takes over so
      // the phone never keeps running a stale mix of index.html / app.js.
      if (typeof navigator !== "undefined" && navigator.serviceWorker && /^https?:$/.test(location.protocol)) {
        var hadController = !!navigator.serviceWorker.controller;
        var reloaded = false;
        try {
          if (typeof navigator.serviceWorker.addEventListener === "function") {
            navigator.serviceWorker.addEventListener("controllerchange", function () {
              if (!hadController || reloaded) return;
              reloaded = true;
              try { location.reload(); } catch (e) {}
            });
          }
        } catch (e) {}
        global.addEventListener("load", function () {
          try {
            var reg = navigator.serviceWorker.register("./sw.js", { scope: "./" });
            if (reg && typeof reg.then === "function") {
              reg.then(function (registration) {
                try {
                  if (registration && typeof registration.update === "function") {
                    var up = registration.update();
                    if (up && typeof up.catch === "function") up.catch(function () {});
                  }
                } catch (e2) {}
              }, function () {});
            }
          } catch (e3) {}
        });
        doc.addEventListener("visibilitychange", function () {
          if (doc.visibilityState !== "visible") return;
          try {
            if (navigator.serviceWorker.getRegistration) {
              navigator.serviceWorker.getRegistration().then(function (reg) {
                var p = reg && typeof reg.update === "function" ? reg.update() : null;
                if (p && typeof p.catch === "function") p.catch(function () {});
              }, function () {});
            }
          } catch (e4) {}
        });
      }
    }

    // Surface any uncaught error on screen: a dead button must never be silent.
    if (typeof global.addEventListener === "function") {
      global.addEventListener("error", function (ev) {
        var msg = (ev && (ev.message || (ev.error && ev.error.message))) || "스크립트 오류";
        showFatalError(msg);
      });
      global.addEventListener("unhandledrejection", function (ev) {
        var r = ev && ev.reason;
        var msg = (r && (r.message || r.code)) ? (r.message || String(r.code)) : String(r || "처리되지 않은 오류");
        showFatalError(msg);
      });
    }

    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", boot);
    else {
      try { boot(); }
      catch (e) {
        showFatalError("시작 오류: " + ((e && e.message) || e));
        throw e;
      }
    }
  }

  if (typeof document !== "undefined") {
    initApp();
  }
})(typeof window !== "undefined" ? window : globalThis);
