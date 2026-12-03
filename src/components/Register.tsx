import React from 'react';
import type { AppUser } from '../types';
import Login, { AuthBanNotice } from './Login';

interface RegisterProps {
  onNavigate: (route: string) => void;
  onSuccess: (verifiedProfile?: AppUser) => void;
  banNotice?: AuthBanNotice | null;
  onBanBlocked?: (notice: AuthBanNotice) => void;
  onClearBanNotice?: () => void;
}

export default function Register({
  onNavigate,
  onSuccess,
  banNotice = null,
  onBanBlocked,
  onClearBanNotice,
}: RegisterProps) {
  return (
    <Login
      onNavigate={onNavigate}
      onSuccess={onSuccess}
      initialMode="register"
      banNotice={banNotice}
      onBanBlocked={onBanBlocked}
      onClearBanNotice={onClearBanNotice}
    />
  );
}
