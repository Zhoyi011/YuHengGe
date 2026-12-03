import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { OTP_POLICY_HINT, PASSWORD_POLICY_HINT } from '../lib/authService';

interface AuthSecurityRulesNoticeProps {
  className?: string;
}

export default function AuthSecurityRulesNotice({
  className = '',
}: AuthSecurityRulesNoticeProps) {
  return (
    <div
      className={`rounded-xl bg-slate-50/85 border border-slate-200/75 px-3.5 py-2.5 text-left space-y-1 ${className}`}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-700">
        <ShieldCheck className="h-3.5 w-3.5 text-indigo-600 shrink-0" />
        <span>安全校验规则说明</span>
      </div>
      <ul className="space-y-0.5 text-[11px] text-slate-600 leading-relaxed pl-5 list-disc">
        <li>{PASSWORD_POLICY_HINT}</li>
        <li>{OTP_POLICY_HINT}</li>
      </ul>
    </div>
  );
}
