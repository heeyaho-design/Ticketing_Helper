// 30분·정각 알림음: 설정 저장, 울릴 시점 판단, 짧은 "띵" 소리 재생.
// 소리는 파일 없이 Web Audio로 만든다. 사이드 패널이 열려 있을 때만 울린다.

export const CLOCK_CHIME_STORAGE_KEY = "clockChimeEnabled";

const CHIME_PERIOD_MS = 30 * 60 * 1000;
// 패널이 잠깐 멈췄다가 돌아와 시각이 크게 건너뛴 경우에는 뒤늦게 울리지 않는다.
const CHIME_MAX_FRAME_GAP_MS = 2000;
const CHIME_FREQUENCIES_HZ = [1046.5, 1568];
const CHIME_PEAK_GAIN = 0.22;
const CHIME_ATTACK_SECONDS = 0.01;
const CHIME_DURATION_SECONDS = 1.4;

export async function getClockChimeEnabled() {
  const stored = await chrome.storage.local.get(CLOCK_CHIME_STORAGE_KEY);
  return stored[CLOCK_CHIME_STORAGE_KEY] === true;
}

export async function setClockChimeEnabled(enabled) {
  await chrome.storage.local.set({ [CLOCK_CHIME_STORAGE_KEY]: enabled === true });
}

// 한국 시간은 UTC와 정시 단위로만 차이 나므로 Unix 시각으로 30분·정각 경계를 판단한다.
export function isClockChimeMoment(previousUnixMs, currentUnixMs) {
  if (!Number.isFinite(previousUnixMs) || !Number.isFinite(currentUnixMs)) {
    return false;
  }
  const gapMs = currentUnixMs - previousUnixMs;
  if (gapMs <= 0 || gapMs > CHIME_MAX_FRAME_GAP_MS) {
    return false;
  }
  return Math.floor(previousUnixMs / CHIME_PERIOD_MS) !== Math.floor(currentUnixMs / CHIME_PERIOD_MS);
}

export function createClockChimePlayer() {
  let audioContext = null;

  function getAudioContext() {
    if (!audioContext) {
      audioContext = new AudioContext();
    }
    return audioContext;
  }

  // 브라우저 자동 재생 제한 때문에 사용자가 패널을 누를 때 오디오를 깨워 둔다.
  async function unlock() {
    const context = getAudioContext();
    if (context.state === "suspended") {
      await context.resume();
    }
    return context.state === "running";
  }

  // 소리를 냈으면 true, 브라우저가 소리를 막고 있으면 false.
  async function play() {
    const isRunning = await unlock();
    if (!isRunning) {
      return false;
    }

    const context = getAudioContext();
    const startAt = context.currentTime;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0.0001, startAt);
    gain.gain.exponentialRampToValueAtTime(CHIME_PEAK_GAIN, startAt + CHIME_ATTACK_SECONDS);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + CHIME_DURATION_SECONDS);
    gain.connect(context.destination);

    CHIME_FREQUENCIES_HZ.forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      oscillator.type = "sine";
      oscillator.frequency.value = frequency;
      const partialGain = context.createGain();
      partialGain.gain.value = index === 0 ? 1 : 0.35;
      oscillator.connect(partialGain);
      partialGain.connect(gain);
      oscillator.start(startAt);
      oscillator.stop(startAt + CHIME_DURATION_SECONDS);
    });
    return true;
  }

  return { unlock, play };
}
