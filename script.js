/**
 * Isyarat.AI - Real-Time Sign Language Translator
 * Core Application Logic, Computer Vision & Speech Synthesis
 */

import { FilesetResolver, HandLandmarker, DrawingUtils } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8/vision_bundle.mjs";

// ==========================================================================
// Application State & Configuration
// ==========================================================================
const config = {
  commitTimeMs: 1200,      // Hold time required to commit a gesture (1.2s)
  gestureCooldownMs: 800,  // Cooldown time after committing before next input
  historyLength: 20,       // Frame history for motion tracking
};

const state = {
  handLandmarker: null,
  drawingUtils: null,
  stream: null,
  isCameraActive: false,
  facingMode: "user",      // "user" (front) or "environment" (back)
  showOverlay: true,
  currentMode: "letter",   // "letter" (A-Z) or "word" (Halo, etc.)
  
  // Real-time Detection State
  currentGesture: "-",
  holdStartTime: null,
  holdProgress: 0,
  isGestureCommitted: false,
  cooldownActive: false,
  cooldownTimer: null,
  
  // Motion History
  motionHistory: [],       // Array of wrist {x, y, z, time} for motion gestures
  
  // Text & Translation State
  accumulatedText: "",
  autoSpeak: true,
};

// Supported letter gestures mapping for user display names
const gestureNames = {
  "A": "Abjad A",
  "B": "Abjad B",
  "D": "Abjad D",
  "I": "Abjad I",
  "L": "Abjad L",
  "U": "Abjad U",
  "V": "Abjad V",
  "W": "Abjad W",
  "Y": "Abjad Y",
  "HALO": "Kata 'HALO'",
  "YA": "Kata 'YA'",
  "TIDAK": "Kata 'TIDAK'",
  "TERIMA KASIH": "Kata 'TERIMA KASIH'",
  "-": "Mencari tangan...",
  "?": "Gestur tidak dikenali"
};

// ==========================================================================
// UI Elements Cache
// ==========================================================================
const els = {
  video: document.getElementById("webcam-video"),
  canvas: document.getElementById("output-canvas"),
  ctx: null, // Initialized later
  statusBadge: document.getElementById("system-status-badge"),
  statusText: document.getElementById("system-status-text"),
  handBadge: document.getElementById("hand-detect-badge"),
  placeholder: document.getElementById("camera-placeholder"),
  floatingOverlay: document.getElementById("floating-gesture-overlay"),
  overlayChar: document.getElementById("overlay-gesture-char"),
  canvasProgress: document.getElementById("canvas-progress-bar-container"),
  canvasProgressFill: document.getElementById("canvas-progress-fill"),
  
  // Buttons
  btnToggleCamera: document.getElementById("btn-toggle-camera"),
  btnSwitchCamera: document.getElementById("btn-switch-camera"),
  btnToggleOverlay: document.getElementById("btn-toggle-overlay"),
  btnModeLetter: document.getElementById("mode-letter"),
  btnModeWord: document.getElementById("mode-word"),
  btnSpeakNow: document.getElementById("btn-speak-now"),
  btnClearText: document.getElementById("btn-clear-text"),
  btnSpace: document.getElementById("btn-space"),
  btnBackspace: document.getElementById("btn-backspace"),
  btnCopyText: document.getElementById("btn-copy-text"),
  
  // Output Fields
  currentChar: document.getElementById("current-char"),
  currentCharName: document.getElementById("current-char-name"),
  holdProgressFill: document.getElementById("hold-progress-fill"),
  accumulatedText: document.getElementById("accumulated-text"),
  
  // Voice Controls
  toggleAutoSpeak: document.getElementById("toggle-auto-speak"),
  selectVoice: document.getElementById("select-voice"),
  sliderRate: document.getElementById("slider-rate"),
  sliderPitch: document.getElementById("slider-pitch"),
  valRate: document.getElementById("val-rate"),
  valPitch: document.getElementById("val-pitch"),
  selectedVoiceLang: document.getElementById("selected-voice-lang"),
  
  // Guides
  tabLettersGuide: document.getElementById("tab-letters-guide"),
  tabWordsGuide: document.getElementById("tab-words-guide"),
};

els.ctx = els.canvas.getContext("2d");

// ==========================================================================
// Initialization & Setup
// ==========================================================================
async function init() {
  updateSystemStatus("Memuat Model AI...", "loading");
  
  try {
    // Initialize Web Speech API first
    initSpeechSynthesis();
    
    // Load MediaPipe HandLandmarker WebAssembly assets
    const vision = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.8/wasm"
    );
    
    state.handLandmarker = await HandLandmarker.createFromModelPath(vision, 
      "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
    );
    
    // Configure Landmarker options for video stream
    await state.handLandmarker.setOptions({
      runningMode: "VIDEO",
      numHands: 2,
      minHandDetectionConfidence: 0.45,
      minHandPresenceConfidence: 0.45,
      minTrackingConfidence: 0.45,
    });
    
    state.drawingUtils = new DrawingUtils(els.ctx);
    
    updateSystemStatus("Sistem Siap", "ready");
    els.btnToggleCamera.disabled = false;
    els.btnSwitchCamera.disabled = false;
    
    // Register Event Listeners
    setupEventListeners();
  } catch (error) {
    console.error("AI Model Initialization Failed:", error);
    updateSystemStatus("Gagal Memuat AI Model", "error");
    alert("Gagal memuat pustaka deteksi tangan MediaPipe. Pastikan koneksi internet Anda stabil.");
  }
}

// Update System Status Header Badge
function updateSystemStatus(text, type) {
  els.statusText.textContent = text;
  els.statusBadge.className = `status-badge status-${type}`;
}

// ==========================================================================
// Web Speech API (Text-to-Speech) Logic
// ==========================================================================
function initSpeechSynthesis() {
  if (!window.speechSynthesis) {
    console.warn("Speech Synthesis not supported in this browser.");
    alert("Peringatan: Browser Anda tidak mendukung Text-to-Speech.");
    return;
  }
  
  // Populate voices dropdown
  const populateVoices = () => {
    const voices = window.speechSynthesis.getVoices();
    els.selectVoice.innerHTML = "";
    
    // Sort voices to put Indonesian first, then English, then others
    const indonesianVoices = voices.filter(v => v.lang.includes("id"));
    const englishVoices = voices.filter(v => v.lang.includes("en") && !v.lang.includes("id"));
    const otherVoices = voices.filter(v => !v.lang.includes("id") && !v.lang.includes("en"));
    
    const sortedVoices = [...indonesianVoices, ...englishVoices, ...otherVoices];
    
    if (sortedVoices.length === 0) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "Suara bawaan sistem";
      els.selectVoice.appendChild(opt);
      return;
    }
    
    sortedVoices.forEach(voice => {
      const opt = document.createElement("option");
      opt.value = voice.name;
      opt.textContent = `${voice.name} (${voice.lang})`;
      
      // Default selection to Indonesian if available
      if (voice.lang.includes("id-ID")) {
        opt.selected = true;
        els.selectedVoiceLang.textContent = voice.lang;
      }
      els.selectVoice.appendChild(opt);
    });
    
    // If no Indonesian voice, default select first one
    if (!els.selectVoice.value && sortedVoices.length > 0) {
      sortedVoices[0].selected = true;
      els.selectedVoiceLang.textContent = sortedVoices[0].lang;
    }
  };
  
  populateVoices();
  if (window.speechSynthesis.onvoiceschanged !== undefined) {
    window.speechSynthesis.onvoiceschanged = populateVoices;
  }
  
  // Audio Voice Dropdown Change Event
  els.selectVoice.addEventListener("change", (e) => {
    const voices = window.speechSynthesis.getVoices();
    const voice = voices.find(v => v.name === e.target.value);
    if (voice) {
      els.selectedVoiceLang.textContent = voice.lang;
    }
  });
}

// Speak translated text
function speakText(text) {
  if (!window.speechSynthesis || !state.autoSpeak || !text || text.trim() === "") return;
  
  // Cancel active speech
  window.speechSynthesis.cancel();
  
  const utterance = new SpeechSynthesisUtterance(text);
  const selectedVoiceName = els.selectVoice.value;
  const voices = window.speechSynthesis.getVoices();
  const voice = voices.find(v => v.name === selectedVoiceName);
  
  if (voice) {
    utterance.voice = voice;
  }
  
  utterance.pitch = parseFloat(els.sliderPitch.value);
  utterance.rate = parseFloat(els.sliderRate.value);
  
  utterance.onstart = () => {
    updateSystemStatus("Suara Memutar...", "active");
  };
  utterance.onend = () => {
    updateSystemStatus("Kamera Aktif & Siap", "ready");
  };
  utterance.onerror = () => {
    updateSystemStatus("Kamera Aktif & Siap", "ready");
  };
  
  window.speechSynthesis.speak(utterance);
}

// ==========================================================================
// Webcam Management
// ==========================================================================
async function toggleCamera() {
  if (state.isCameraActive) {
    stopCamera();
  } else {
    await startCamera();
  }
}

async function startCamera() {
  updateSystemStatus("Mengaktifkan Kamera...", "loading");
  
  const constraints = {
    video: {
      facingMode: state.facingMode,
      width: { ideal: 640 },
      height: { ideal: 480 }
    },
    audio: false
  };
  
  try {
    state.stream = await navigator.mediaDevices.getUserMedia(constraints);
    els.video.srcObject = state.stream;
    
    // Play video element
    await new Promise((resolve) => {
      els.video.onloadedmetadata = () => {
        els.video.play();
        resolve();
      };
    });
    
    state.isCameraActive = true;
    els.placeholder.classList.add("hidden");
    
    // Synchronize canvas size with video aspect ratio
    adjustCanvasSize();
    
    // Enable/Update buttons
    els.btnToggleCamera.innerHTML = '<i data-lucide="video-off"></i><span>Matikan Kamera</span>';
    els.btnToggleCamera.classList.remove("btn-primary");
    els.btnToggleCamera.classList.add("btn-secondary");
    lucide.createIcons();
    
    updateSystemStatus("Kamera Aktif & Siap", "ready");
    
    // Start continuous computer vision loop
    requestAnimationFrame(predictLoop);
  } catch (error) {
    console.error("Camera Access Failed:", error);
    updateSystemStatus("Kamera Gagal Diakses", "error");
    alert("Gagal mengakses webcam. Pastikan Anda telah memberikan izin akses kamera.");
    stopCamera();
  }
}

function stopCamera() {
  if (state.stream) {
    state.stream.getTracks().forEach(track => track.stop());
  }
  
  els.video.srcObject = null;
  state.isCameraActive = false;
  
  // Clear canvas
  els.ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
  
  // Show placeholder
  els.placeholder.classList.remove("hidden");
  
  // Reset overlay values
  hideOverlay();
  updateHandDetectionBadge(false);
  resetHoldState();
  
  // Reset buttons
  els.btnToggleCamera.innerHTML = '<i data-lucide="video"></i><span>Mulai Kamera</span>';
  els.btnToggleCamera.classList.remove("btn-secondary");
  els.btnToggleCamera.classList.add("btn-primary");
  lucide.createIcons();
  
  updateSystemStatus("Kamera Nonaktif", "ready");
}

async function switchCamera() {
  state.facingMode = state.facingMode === "user" ? "environment" : "user";
  if (state.isCameraActive) {
    stopCamera();
    await startCamera();
  }
}

function adjustCanvasSize() {
  const width = els.video.videoWidth || 640;
  const height = els.video.videoHeight || 480;
  els.canvas.width = width;
  els.canvas.height = height;
}

// ==========================================================================
// Hand Landmarks & Gesture Detection Heuristics
// ==========================================================================

// Helper: Calculate 3D Distance between 2 landmarks
function dist3D(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

// Helper: Calculate 3D Distance normalized by hand size
function normDist(a, b, handSize) {
  return dist3D(a, b) / handSize;
}

// Core Hand Landmark Classification Engine
function classifyGesture(landmarks) {
  // 1. Establish hand size normalize factor
  // Wrist (0) to Middle Finger MCP joint (9) is a stable palm radius
  const handSize = dist3D(landmarks[0], landmarks[9]);
  if (handSize === 0) return "?";
  
  // 2. Measure extensions of 4 fingers
  // Comparison: is the distance from wrist to tip greater than wrist to PIP joint?
  // We add a tiny factor (1.12) to PIP distance to prevent noise.
  const indexExtended = dist3D(landmarks[8], landmarks[0]) > dist3D(landmarks[6], landmarks[0]) * 1.15;
  const middleExtended = dist3D(landmarks[12], landmarks[0]) > dist3D(landmarks[10], landmarks[0]) * 1.15;
  const ringExtended = dist3D(landmarks[16], landmarks[0]) > dist3D(landmarks[14], landmarks[0]) * 1.15;
  const pinkyExtended = dist3D(landmarks[20], landmarks[0]) > dist3D(landmarks[18], landmarks[0]) * 1.15;
  
  // Thumb Extension Measurement:
  // Since thumb folds sideways, check distance from thumb tip (4) to Index MCP base (5).
  // If thumb is pointing far outward, the distance is large.
  const thumbExtended = normDist(landmarks[4], landmarks[5], handSize) > 0.62;
  
  // Create gesture state fingerprint: [Thumb, Index, Middle, Ring, Pinky]
  const fingers = [thumbExtended, indexExtended, middleExtended, ringExtended, pinkyExtended];
  
  // Standard 3D distance calculations for specific features
  const dThumbTipIndexTip = normDist(landmarks[4], landmarks[8], handSize);
  const dIndexTipMiddleTip = normDist(landmarks[8], landmarks[12], handSize);
  const dThumbTipMiddleTip = normDist(landmarks[4], landmarks[12], handSize);
  
  // ==========================================
  // Letter Mode Gesture Definitions (A-Z)
  // ==========================================
  
  // Y: Shaka (Thumb & Pinky open, others closed)
  if (fingers[0] && !fingers[1] && !fingers[2] && !fingers[3] && fingers[4]) {
    return "Y";
  }
  
  // L: L-shape (Thumb & Index open, others closed)
  if (fingers[0] && fingers[1] && !fingers[2] && !fingers[3] && !fingers[4]) {
    return "L";
  }
  
  // V: Peace Sign (Index & Middle open, thumb closed or folded, ring/pinky closed)
  if (!fingers[0] && fingers[1] && fingers[2] && !fingers[3] && !fingers[4]) {
    // Verify fingers are spread apart (V shape)
    if (dIndexTipMiddleTip > 0.3) {
      return "V";
    }
    // U: Index & Middle open side-by-side (touching or close)
    else {
      return "U";
    }
  }
  
  // W: Three fingers open (Index, Middle, Ring open, Pinky closed, Thumb closed)
  if (!fingers[0] && fingers[1] && fingers[2] && fingers[3] && !fingers[4]) {
    return "W";
  }
  
  // I: Only pinky open
  if (!fingers[0] && !fingers[1] && !fingers[2] && !fingers[3] && fingers[4]) {
    return "I";
  }
  
  // D: Only index pointing up, others touching thumb
  if (!fingers[0] && fingers[1] && !fingers[2] && !fingers[3] && !fingers[4]) {
    // Double check that thumb tip is near the folded fingers
    return "D";
  }
  
  // B: Flat Hand (Index, Middle, Ring, Pinky extended, Thumb folded across palm)
  if (!fingers[0] && fingers[1] && fingers[2] && fingers[3] && fingers[4]) {
    return "B";
  }
  
  // A: Fist (All fingers folded tightly, thumb closed alongside index)
  if (!fingers[0] && !fingers[1] && !fingers[2] && !fingers[3] && !fingers[4]) {
    // Double check thumb position: Thumb Tip (4) is close to Index MCP (5) or PIP (6)
    if (normDist(landmarks[4], landmarks[6], handSize) < 0.6) {
      return "A";
    }
  }

  // ==========================================
  // Custom Motion Handlers & fallback check
  // ==========================================
  return "?";
}

// Track motion vectors to detect words like YA (fist nod) and TIDAK (index shake)
function detectMotionGesture(landmarks, staticGesture) {
  const wrist = landmarks[0];
  const currentTime = performance.now();
  
  // Push wrist coordinates to history queue
  state.motionHistory.push({ x: wrist.x, y: wrist.y, z: wrist.z, time: currentTime });
  
  // Limit history buffer size
  if (state.motionHistory.length > config.historyLength) {
    state.motionHistory.shift();
  }
  
  if (state.motionHistory.length < 10) return staticGesture;
  
  // Calculate standard deviation of X and Y coordinate vectors to capture shaking/nodding
  const xValues = state.motionHistory.map(pt => pt.x);
  const yValues = state.motionHistory.map(pt => pt.y);
  
  const meanX = xValues.reduce((a, b) => a + b, 0) / xValues.length;
  const meanY = yValues.reduce((a, b) => a + b, 0) / yValues.length;
  
  const stdDevX = Math.sqrt(xValues.map(x => Math.pow(x - meanX, 2)).reduce((a, b) => a + b, 0) / xValues.length);
  const stdDevY = Math.sqrt(yValues.map(y => Math.pow(y - meanY, 2)).reduce((a, b) => a + b, 0) / yValues.length);
  
  // Word YA: Node motion (Up-down movement of a fist)
  // Check if hand is in a fist (A) and moving up/down (High Y variance, Low X variance)
  if (staticGesture === "A" && stdDevY > 0.035 && stdDevX < 0.015) {
    return "YA";
  }
  
  // Word TIDAK: Shake motion (Left-right movement of index finger)
  // Check if hand is pointing up (D) and moving left/right (High X variance, Low Y variance)
  if (staticGesture === "D" && stdDevX > 0.035 && stdDevY < 0.015) {
    return "TIDAK";
  }
  
  // Word HALO: Waving (Flat hand waving left-to-right)
  // Check if hand is flat (B) and moving side to side
  if (staticGesture === "B" && stdDevX > 0.04 && stdDevY < 0.02) {
    return "HALO";
  }

  // Word TERIMA KASIH: Flat hand (B) moving downward and forward (Y increases in MediaPipe coordinates)
  if (staticGesture === "B" && state.motionHistory.length >= 15) {
    const firstPoint = state.motionHistory[0];
    const lastPoint = state.motionHistory[state.motionHistory.length - 1];
    
    // Moving downwards (MediaPipe top is 0, bottom is 1, so moving down increases Y coordinate value)
    const yDelta = lastPoint.y - firstPoint.y;
    // Speed should be significant
    if (yDelta > 0.08 && stdDevX < 0.025) {
      return "TERIMA KASIH";
    }
  }
  
  return staticGesture;
}

// ==========================================================================
// Main Real-Time Frame Processing Loop
// ==========================================================================
let lastVideoTime = -1;

function predictLoop() {
  if (!state.isCameraActive) return;
  
  const video = els.video;
  
  // Process only on new camera frame to optimize performance
  if (video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    
    // Draw raw camera feed mirrored onto canvas first
    els.ctx.save();
    els.ctx.clearRect(0, 0, els.canvas.width, els.canvas.height);
    els.ctx.drawImage(video, 0, 0, els.canvas.width, els.canvas.height);
    
    // Run hand landmark detector
    const startTimeMs = performance.now();
    const results = state.handLandmarker.detectForVideo(video, startTimeMs);
    
    let activeGesture = "-";
    
    if (results.landmarks && results.landmarks.length > 0) {
      updateHandDetectionBadge(true);
      
      // We process the first detected hand for alphabet and basic words
      const primaryHandLandmarks = results.landmarks[0];
      
      // Calculate static coordinates mapping
      const staticGesture = classifyGesture(primaryHandLandmarks);
      
      // Calculate dynamic movements on top of static coordinates
      activeGesture = detectMotionGesture(primaryHandLandmarks, staticGesture);
      
      // Render overlay skeleton (glow effect)
      if (state.showOverlay) {
        els.ctx.shadowColor = "rgba(0, 242, 254, 0.5)";
        els.ctx.shadowBlur = 12;
        
        // Draw bones
        state.drawingUtils.drawConnectors(
          primaryHandLandmarks,
          HandLandmarker.HAND_CONNECTIONS,
          { color: "#b155ff", lineWidth: 4 }
        );
        
        // Draw joints
        state.drawingUtils.drawLandmarks(
          primaryHandLandmarks,
          { color: "#00f2fe", lineWidth: 1, radius: 4 }
        );
        
        els.ctx.shadowBlur = 0; // Restore shadow
      }
    } else {
      updateHandDetectionBadge(false);
      state.motionHistory = []; // Clear history buffer
    }
    
    els.ctx.restore();
    
    // Handle Translation commits based on active gesture
    handleGestureInput(activeGesture);
  }
  
  // Loop frame request
  requestAnimationFrame(predictLoop);
}

// Update hand presence badge
function updateHandDetectionBadge(detected) {
  if (detected) {
    els.handBadge.textContent = "Tangan Terdeteksi";
    els.handBadge.className = "badge-overlay-status detected";
  } else {
    els.handBadge.textContent = "Tidak Ada Tangan";
    els.handBadge.className = "badge-overlay-status";
  }
}

// ==========================================================================
// Hold & Commit Logic (Input Controller)
// ==========================================================================
function handleGestureInput(gesture) {
  // If cooldown is active (just committed), ignore inputs
  if (state.cooldownActive) {
    updateHoldUI(gesture, 0);
    return;
  }
  
  // If no hand is detected or gesture is unknown
  if (gesture === "-" || gesture === "?") {
    resetHoldState();
    updateHoldUI(gesture, 0);
    return;
  }
  
  // Filter out gestures that don't match the current application mode
  const isWordGesture = ["HALO", "YA", "TIDAK", "TERIMA KASIH"].includes(gesture);
  if (state.currentMode === "letter" && isWordGesture) {
    resetHoldState();
    updateHoldUI(gesture, 0);
    return;
  }
  if (state.currentMode === "word" && !isWordGesture) {
    resetHoldState();
    updateHoldUI(gesture, 0);
    return;
  }
  
  const currentTime = performance.now();
  
  // Start holding new gesture
  if (state.currentGesture !== gesture) {
    state.currentGesture = gesture;
    state.holdStartTime = currentTime;
    state.isGestureCommitted = false;
    state.holdProgress = 0;
  } else if (!state.isGestureCommitted) {
    // Continue holding
    const elapsed = currentTime - state.holdStartTime;
    state.holdProgress = Math.min((elapsed / config.commitTimeMs) * 100, 100);
    
    // If progress complete (100%), commit!
    if (state.holdProgress >= 100) {
      commitGesture(gesture);
    }
  }
  
  updateHoldUI(gesture, state.holdProgress);
}

function resetHoldState() {
  state.currentGesture = "-";
  state.holdStartTime = null;
  state.holdProgress = 0;
  state.isGestureCommitted = false;
}

// Update Hold Visual Feedback in UI
function updateHoldUI(gesture, progress) {
  // Update Real-time character displays
  els.currentChar.textContent = gesture;
  els.currentCharName.textContent = gestureNames[gesture] || "Mencari Tangan...";
  
  // Update floating overlay
  if (gesture !== "-" && gesture !== "?") {
    els.overlayChar.textContent = gesture;
    els.floatingOverlay.classList.remove("hidden");
    
    // Show hold progress bar on canvas
    els.canvasProgressFill.style.width = `${progress}%`;
    els.canvasProgress.classList.remove("hidden");
  } else {
    hideOverlay();
  }
  
  // Update sidebar progress bar
  els.holdProgressFill.style.width = `${progress}%`;
  
  // Color code progress bar base on status
  if (progress >= 100) {
    els.holdProgressFill.style.background = "var(--primary-glow)";
    els.canvasProgressFill.style.background = "var(--primary-glow)";
  } else {
    els.holdProgressFill.style.background = "var(--secondary-glow)";
    els.canvasProgressFill.style.background = "var(--secondary-glow)";
  }
}

function hideOverlay() {
  els.floatingOverlay.classList.add("hidden");
  els.canvasProgress.classList.add("hidden");
}

// Commit gesture text & TTS
function commitGesture(gesture) {
  state.isGestureCommitted = true;
  
  // Add styling flash effect to indicators
  els.currentChar.classList.add("animate-pulse");
  setTimeout(() => els.currentChar.classList.remove("animate-pulse"), 400);
  
  // 1. Process Text Insertion
  let insertion = "";
  if (state.currentMode === "letter") {
    insertion = gesture; // Append single character
    state.accumulatedText += insertion;
  } else {
    // Mode Word: Append full word with trailing space
    insertion = gesture;
    state.accumulatedText += (state.accumulatedText === "" ? "" : " ") + insertion;
  }
  
  els.accumulatedText.value = state.accumulatedText;
  els.accumulatedText.scrollTop = els.accumulatedText.scrollHeight; // Auto scroll
  
  // 2. Play Speech Synthesis (TTS)
  speakText(insertion);
  
  // 3. Initiate Cooldown to avoid repetitive inputs
  activateCooldown();
}

function activateCooldown() {
  state.cooldownActive = true;
  resetHoldState();
  
  // Clear any existing timer
  if (state.cooldownTimer) clearTimeout(state.cooldownTimer);
  
  state.cooldownTimer = setTimeout(() => {
    state.cooldownActive = false;
  }, config.gestureCooldownMs);
}

// ==========================================================================
// UI Actions & Controls Layout Mapping
// ==========================================================================
function setupEventListeners() {
  // Camera toggle button
  els.btnToggleCamera.addEventListener("click", toggleCamera);
  
  // Camera front/back switch
  els.btnSwitchCamera.addEventListener("click", switchCamera);
  
  // Skeleton overlay toggle
  els.btnToggleOverlay.addEventListener("click", () => {
    state.showOverlay = !state.showOverlay;
    if (state.showOverlay) {
      els.btnToggleOverlay.classList.add("active");
      els.btnToggleOverlay.querySelector("span").textContent = "Skelet (On)";
    } else {
      els.btnToggleOverlay.classList.remove("active");
      els.btnToggleOverlay.querySelector("span").textContent = "Skelet (Off)";
    }
  });
  
  // Mode Selection: Letters
  els.btnModeLetter.addEventListener("click", () => {
    if (state.currentMode === "letter") return;
    state.currentMode = "letter";
    els.btnModeLetter.classList.add("active");
    els.btnModeWord.classList.remove("active");
    els.tabLettersGuide.classList.remove("hidden");
    els.tabWordsGuide.classList.add("hidden");
    resetHoldState();
  });
  
  // Mode Selection: Words
  els.btnModeWord.addEventListener("click", () => {
    if (state.currentMode === "word") return;
    state.currentMode = "word";
    els.btnModeWord.classList.add("active");
    els.btnModeLetter.classList.remove("active");
    els.tabWordsGuide.classList.remove("hidden");
    els.tabLettersGuide.classList.add("hidden");
    resetHoldState();
  });
  
  // Auto Speak Speech Toggle
  els.toggleAutoSpeak.addEventListener("change", (e) => {
    state.autoSpeak = e.target.checked;
  });
  
  // Speech controls display updates
  els.sliderRate.addEventListener("input", (e) => {
    els.valRate.textContent = `${parseFloat(e.target.value).toFixed(1)}x`;
  });
  
  els.sliderPitch.addEventListener("input", (e) => {
    els.valPitch.textContent = parseFloat(e.target.value).toFixed(1);
  });
  
  // Clear Textbox button
  els.btnClearText.addEventListener("click", () => {
    state.accumulatedText = "";
    els.accumulatedText.value = "";
    resetHoldState();
  });
  
  // Speak Full Sentence button
  els.btnSpeakNow.addEventListener("click", () => {
    // Temporarily bypass autoSpeak setting for manual button trigger
    const backupAutoSpeak = state.autoSpeak;
    state.autoSpeak = true;
    speakText(state.accumulatedText || "Tidak ada teks untuk dilafalkan");
    state.autoSpeak = backupAutoSpeak;
  });
  
  // Manual text edits quick buttons
  els.btnSpace.addEventListener("click", () => {
    state.accumulatedText += " ";
    els.accumulatedText.value = state.accumulatedText;
    speakText("Spasi");
  });
  
  els.btnBackspace.addEventListener("click", () => {
    if (state.accumulatedText.length === 0) return;
    
    // Backspace: if last character is space, delete space, else delete last word/char
    if (state.accumulatedText.endsWith(" ")) {
      state.accumulatedText = state.accumulatedText.slice(0, -1);
    } else {
      // Delete up to last space if in word mode, or just last character
      if (state.currentMode === "word") {
        const lastSpace = state.accumulatedText.lastIndexOf(" ");
        if (lastSpace === -1) {
          state.accumulatedText = "";
        } else {
          state.accumulatedText = state.accumulatedText.slice(0, lastSpace);
        }
      } else {
        state.accumulatedText = state.accumulatedText.slice(0, -1);
      }
    }
    els.accumulatedText.value = state.accumulatedText;
  });
  
  els.btnCopyText.addEventListener("click", () => {
    if (!state.accumulatedText) return;
    navigator.clipboard.writeText(state.accumulatedText)
      .then(() => {
        const originalText = els.btnCopyText.innerHTML;
        els.btnCopyText.innerHTML = '<i data-lucide="check"></i><span>Tersalin!</span>';
        lucide.createIcons();
        setTimeout(() => {
          els.btnCopyText.innerHTML = originalText;
          lucide.createIcons();
        }, 1500);
      })
      .catch(err => {
        console.error("Gagal menyalin teks:", err);
      });
  });
}

// ==========================================================================
// Bootstrap Application
// ==========================================================================
document.addEventListener("DOMContentLoaded", () => {
  // Render lucide svg icons
  lucide.createIcons();
  
  // Initialize AI Hand landmarker
  init();
});
