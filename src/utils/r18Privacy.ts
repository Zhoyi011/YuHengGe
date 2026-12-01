import { useState, useEffect, useCallback } from 'react';
import { safeLocalStorage } from './safeStorage';

const AUTO_BLUR_R18_KEY = 'yuhengge_auto_blur_r18';
const PRIVACY_CHANGE_EVENT = 'yuhengge:r18-privacy-change';
const SAFE_MODE_RESET_EVENT = 'yuhengge:safe-mode-activated';

let currentSafeModeEpoch = 0;

export function getAutoBlurR18(): boolean {
  return safeLocalStorage.getItem(AUTO_BLUR_R18_KEY) !== 'false';
}

export function setAutoBlurR18(enabled: boolean): void {
  safeLocalStorage.setItem(AUTO_BLUR_R18_KEY, enabled ? 'true' : 'false');
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PRIVACY_CHANGE_EVENT, { detail: { autoBlurR18: enabled } }));
  }
}

export function getSafeModeEpoch(): number {
  return currentSafeModeEpoch;
}

/**
 * Triggers a global Safe Mode privacy reset:
 * - Re-enables R18 cover/image auto-blur
 * - Increments safeModeEpoch so all revealed R18 previews immediately re-blur
 */
export function triggerSafeModeReset(): number {
  currentSafeModeEpoch += 1;
  safeLocalStorage.setItem(AUTO_BLUR_R18_KEY, 'true');
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PRIVACY_CHANGE_EVENT, { detail: { autoBlurR18: true } }));
    window.dispatchEvent(
      new CustomEvent(SAFE_MODE_RESET_EVENT, { detail: { epoch: currentSafeModeEpoch } })
    );
  }
  return currentSafeModeEpoch;
}

export function useR18Privacy() {
  const [autoBlurR18, setAutoBlurState] = useState<boolean>(() => getAutoBlurR18());
  const [safeModeEpoch, setSafeModeEpoch] = useState<number>(() => getSafeModeEpoch());

  useEffect(() => {
    const handlePrivacyChange = () => {
      setAutoBlurState(getAutoBlurR18());
    };
    const handleSafeModeReset = () => {
      setAutoBlurState(getAutoBlurR18());
      setSafeModeEpoch(getSafeModeEpoch());
    };

    window.addEventListener(PRIVACY_CHANGE_EVENT, handlePrivacyChange);
    window.addEventListener(SAFE_MODE_RESET_EVENT, handleSafeModeReset);
    return () => {
      window.removeEventListener(PRIVACY_CHANGE_EVENT, handlePrivacyChange);
      window.removeEventListener(SAFE_MODE_RESET_EVENT, handleSafeModeReset);
    };
  }, []);

  const updateAutoBlurR18 = useCallback((enabled: boolean) => {
    setAutoBlurR18(enabled);
  }, []);

  return {
    autoBlurR18,
    setAutoBlurR18: updateAutoBlurR18,
    safeModeEpoch,
  };
}
