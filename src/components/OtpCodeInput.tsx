import React, { useRef } from 'react';

interface OtpCodeInputProps {
  value: string;
  onChange: (nextValue: string) => void;
  disabled?: boolean;
  hasError?: boolean;
  idPrefix?: string;
}

export default function OtpCodeInput({
  value,
  onChange,
  disabled = false,
  hasError = false,
  idPrefix = 'otp-digit',
}: OtpCodeInputProps) {
  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const normalized = String(value || '').replace(/\D/g, '').slice(0, 6);
  const digits = Array.from({ length: 6 }, (_, idx) => normalized[idx] || '');

  const focusIndex = (index: number) => {
    const clamped = Math.max(0, Math.min(5, index));
    inputRefs.current[clamped]?.focus();
    inputRefs.current[clamped]?.select();
  };

  const handleDigitChange = (index: number, raw: string) => {
    const clean = raw.replace(/\D/g, '');
    if (!clean) {
      const nextArr = [...digits];
      nextArr[index] = '';
      onChange(nextArr.join(''));
      return;
    }

    // Handle multi-digit paste or mobile SMS/Email one-time-code autofill
    if (clean.length > 1) {
      const nextArr = [...digits];
      const chars = clean.slice(0, 6 - index).split('');
      chars.forEach((ch, offset) => {
        nextArr[index + offset] = ch;
      });
      // If user pasted full 6-digit code into any box, fill from box 0
      if (clean.length >= 6) {
        const full = clean.slice(0, 6);
        onChange(full);
        focusIndex(5);
        return;
      }
      onChange(nextArr.join(''));
      focusIndex(Math.min(5, index + chars.length));
      return;
    }

    const nextArr = [...digits];
    nextArr[index] = clean[0];
    onChange(nextArr.join(''));
    if (index < 5) {
      focusIndex(index + 1);
    }
  };

  const handleKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (digits[index]) {
        e.preventDefault();
        const nextArr = [...digits];
        nextArr[index] = '';
        onChange(nextArr.join(''));
      } else if (index > 0) {
        e.preventDefault();
        const nextArr = [...digits];
        nextArr[index - 1] = '';
        onChange(nextArr.join(''));
        focusIndex(index - 1);
      }
      return;
    }

    if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      focusIndex(index - 1);
      return;
    }

    if (e.key === 'ArrowRight' && index < 5) {
      e.preventDefault();
      focusIndex(index + 1);
    }
  };

  const handlePaste = (index: number, e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text');
    const clean = pasted.replace(/\D/g, '');
    if (!clean) return;
    e.preventDefault();

    if (clean.length >= 6) {
      onChange(clean.slice(0, 6));
      focusIndex(5);
      return;
    }

    const nextArr = [...digits];
    const chars = clean.split('');
    chars.forEach((ch, offset) => {
      if (index + offset < 6) {
        nextArr[index + offset] = ch;
      }
    });
    onChange(nextArr.join(''));
    focusIndex(Math.min(5, index + chars.length));
  };

  return (
    <div className="grid grid-cols-6 gap-2 sm:gap-2.5" role="group" aria-label="6 位数字验证码">
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(el) => {
            inputRefs.current[index] = el;
          }}
          id={`${idPrefix}-${index}`}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          maxLength={6}
          value={digit}
          disabled={disabled}
          onChange={(e) => handleDigitChange(index, e.target.value)}
          onKeyDown={(e) => handleKeyDown(index, e)}
          onPaste={(e) => handlePaste(index, e)}
          onFocus={(e) => e.target.select()}
          aria-label={`验证码第 ${index + 1} 位`}
          className={`allow-paste h-12 w-full rounded-xl border text-center font-mono text-lg font-bold tracking-wider transition-all focus:outline-none focus:ring-2 disabled:opacity-55 ${
            hasError
              ? 'border-rose-300 bg-rose-50/40 text-rose-700 focus:border-rose-400 focus:ring-rose-500/20'
              : digit
                ? 'border-indigo-300 bg-indigo-50/30 text-indigo-700 focus:border-indigo-500 focus:ring-indigo-500/20'
                : 'border-gray-200 bg-gray-50/50 text-gray-900 focus:bg-white focus:border-indigo-400 focus:ring-indigo-500/20'
          }`}
        />
      ))}
    </div>
  );
}
