import React from 'react';
import { Check, Circle } from 'lucide-react';
import { evaluateStrongPassword, PASSWORD_POLICY_HINT } from '../lib/authService';

interface PasswordPolicyChecklistProps {
  password: string;
  showChecks?: boolean;
}

export default function PasswordPolicyChecklist({
  password,
  showChecks = true,
}: PasswordPolicyChecklistProps) {
  const checks = evaluateStrongPassword(password);
  const hasInput = password.length > 0;

  const items = [
    { key: 'minLength', label: '至少 6 位', ok: checks.minLength },
    { key: 'hasUppercase', label: '大写字母 A-Z', ok: checks.hasUppercase },
    { key: 'hasLowercase', label: '小写字母 a-z', ok: checks.hasLowercase },
    { key: 'hasDigit', label: '数字 0-9', ok: checks.hasDigit },
    { key: 'hasSymbol', label: '特殊符号', ok: checks.hasSymbol },
  ];

  return (
    <div className="rounded-xl bg-gray-50/80 border border-gray-100 p-2.5 space-y-2 text-left">
      <p className="text-[11px] font-semibold text-gray-500 leading-relaxed">
        {PASSWORD_POLICY_HINT}
      </p>
      {showChecks && (
        <div className="flex flex-wrap gap-1.5">
          {items.map((item) => (
            <span
              key={item.key}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold border transition-colors ${
                item.ok
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                  : hasInput
                    ? 'bg-amber-50/70 border-amber-200/70 text-amber-700'
                    : 'bg-white border-gray-200 text-gray-500'
              }`}
            >
              {item.ok ? (
                <Check className="h-2.5 w-2.5 text-emerald-600 shrink-0" />
              ) : (
                <Circle className="h-2.5 w-2.5 opacity-45 shrink-0" />
              )}
              <span>{item.label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
