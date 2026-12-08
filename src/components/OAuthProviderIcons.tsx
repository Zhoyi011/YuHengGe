import React from 'react';
import { Mail } from 'lucide-react';
import type { OAuthProviderId } from '../lib/supabase';

export interface OAuthProviderVisualConfig {
  id: OAuthProviderId;
  label: string;
  shortLabel: string;
  subtitle: string;
  buttonClass: string;
  badgeClass: string;
}

export const OAUTH_PROVIDERS_CONFIG: OAuthProviderVisualConfig[] = [
  {
    id: 'google',
    label: 'Google',
    shortLabel: 'Google',
    subtitle: '使用 Google 账号授权',
    buttonClass:
      'bg-white/90 dark:bg-stone-800/90 border-[#e2d7c7] dark:border-stone-700 text-stone-900 dark:text-stone-100 hover:border-indigo-300 dark:hover:border-indigo-500/60 hover:bg-[#faf6f0] dark:hover:bg-stone-800',
    badgeClass:
      'bg-blue-50/80 dark:bg-blue-950/40 border-blue-200/70 dark:border-blue-800/50 text-blue-800 dark:text-blue-200',
  },
  {
    id: 'github',
    label: 'GitHub',
    shortLabel: 'GitHub',
    subtitle: '使用 GitHub 开发者账号授权',
    buttonClass:
      'bg-[#24292f] dark:bg-stone-800 border-[#24292f] dark:border-stone-700 text-white hover:bg-[#1b1f23] dark:hover:bg-stone-700',
    badgeClass:
      'bg-stone-100 dark:bg-stone-800 border-stone-300/80 dark:border-stone-700 text-stone-800 dark:text-stone-200',
  },
  {
    id: 'discord',
    label: 'Discord',
    shortLabel: 'Discord',
    subtitle: '使用 Discord 社区账号授权',
    buttonClass:
      'bg-[#5865F2] border-[#4752C4] text-white hover:bg-[#4752C4]',
    badgeClass:
      'bg-indigo-50 dark:bg-indigo-950/50 border-indigo-200/80 dark:border-indigo-800/50 text-indigo-800 dark:text-indigo-200',
  },
];

export function getProviderBadgeClass(provider: string): string {
  const key = String(provider).toLowerCase().trim();
  const matched = OAUTH_PROVIDERS_CONFIG.find((cfg) => cfg.id === key);
  if (matched) return matched.badgeClass;
  if (key === 'email') {
    return 'bg-[#f6efe4] dark:bg-amber-950/35 border-[#e3d4be] dark:border-amber-800/50 text-[#7c2d12] dark:text-amber-200';
  }
  return 'bg-stone-100 dark:bg-stone-800 border-stone-200 dark:border-stone-700 text-stone-700 dark:text-stone-300';
}

export function ProviderBrandIcon({
  provider,
  className = 'h-4 w-4 shrink-0',
}: {
  provider: string;
  className?: string;
}) {
  const key = String(provider).toLowerCase();

  if (key === 'google') {
    return (
      <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="#4285F4"
          d="M23.745 12.27c0-.77-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.68-5.17 3.68-8.82z"
        />
        <path
          fill="#34A853"
          d="M12 24c3.24 0 5.97-1.08 7.96-2.91l-3.86-3c-1.08.72-2.45 1.16-4.1 1.16-3.15 0-5.81-2.13-6.76-5.01H1.32v3.1c2 3.97 6.11 6.66 10.68 6.66z"
        />
        <path
          fill="#FBBC05"
          d="M5.24 14.24a7.19 7.19 0 0 1 0-4.48V6.66H1.32a11.956 11.956 0 0 0 0 10.68l3.92-3.1z"
        />
        <path
          fill="#EA4335"
          d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.43 0 3.32 2.69 1.32 6.66l3.92 3.1c.95-2.88 3.61-5.01 6.76-5.01z"
        />
      </svg>
    );
  }

  if (key === 'github') {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
        />
      </svg>
    );
  }

  if (key === 'discord') {
    return (
      <svg className={className} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M20.317 4.37a19.791 19.791 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.03zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z" />
      </svg>
    );
  }

  return <Mail className={className} aria-hidden="true" />;
}
