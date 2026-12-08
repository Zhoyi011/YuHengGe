import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertCircle,
  CheckCircle2,
  Link2,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Unlink,
} from 'lucide-react';
import {
  AccountIdentityInfo,
  BannedAccountError,
  formatSupabaseAuthError,
  getAccountIdentities,
  linkAccountIdentity,
  unlinkAccountIdentity,
} from '../lib/authService';
import { OAuthProviderId, supabase } from '../lib/supabase';
import { OAUTH_PROVIDERS_CONFIG, ProviderBrandIcon } from './OAuthProviderIcons';

interface IdentityBindingManagerProps {
  currentUserId: string;
  isMockUser?: boolean;
  onIdentityUpdated?: () => void;
}

function formatIdentityDate(iso?: string): string {
  if (!iso) return '—';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '—';
  return new Date(ts).toLocaleDateString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
}

export default function IdentityBindingManager({
  currentUserId,
  isMockUser = false,
  onIdentityUpdated,
}: IdentityBindingManagerProps) {
  const [identities, setIdentities] = useState<AccountIdentityInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [linkingProvider, setLinkingProvider] = useState<OAuthProviderId | null>(null);
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);
  const [confirmUnlinkTarget, setConfirmUnlinkTarget] = useState<AccountIdentityInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const loadIdentities = useCallback(
    async (silent = false) => {
      if (isMockUser || currentUserId.startsWith('mock-')) {
        setLoading(false);
        setIdentities([]);
        return;
      }
      if (silent) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      try {
        const res = await getAccountIdentities();
        setIdentities(res.identities);
        setError(null);
      } catch (err) {
        setError(formatSupabaseAuthError(err, 'identity'));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [currentUserId, isMockUser]
  );

  useEffect(() => {
    void loadIdentities(false);
  }, [loadIdentities]);

  // Refresh bound identities if auth state updates externally (e.g. Capacitor native deep-link)
  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'USER_UPDATED' || event === 'TOKEN_REFRESHED' || event === 'SIGNED_IN') {
        void loadIdentities(true);
      }
    });
    return () => {
      sub.subscription.unsubscribe();
    };
  }, [loadIdentities]);

  const boundProviderSet = useMemo(() => {
    return new Set(identities.map((item) => item.provider.toLowerCase()));
  }, [identities]);

  const availableToLink = useMemo(() => {
    return OAUTH_PROVIDERS_CONFIG.filter((cfg) => !boundProviderSet.has(cfg.id));
  }, [boundProviderSet]);

  const isOnlySingleIdentity = identities.length <= 1;
  const isBusy = Boolean(linkingProvider) || Boolean(unlinkingId);

  const handleBindProvider = async (provider: OAuthProviderId) => {
    if (isBusy || isMockUser) return;
    setError(null);
    setSuccessNotice(null);
    setConfirmUnlinkTarget(null);
    setLinkingProvider(provider);

    try {
      const result = await linkAccountIdentity(provider);
      if (result.completedImmediately) {
        setIdentities(result.identities);
        const label =
          OAUTH_PROVIDERS_CONFIG.find((c) => c.id === provider)?.label || provider;
        setSuccessNotice(`已成功绑定 ${label} 身份，后续可直接使用该方式快捷登录。`);
        onIdentityUpdated?.();
      }
    } catch (err) {
      if (err instanceof BannedAccountError) {
        setError(err.message);
      } else {
        setError(formatSupabaseAuthError(err, 'identity'));
      }
    } finally {
      setLinkingProvider(null);
    }
  };

  const handleRequestUnlink = (item: AccountIdentityInfo) => {
    setError(null);
    setSuccessNotice(null);

    if (identities.length <= 1) {
      setError(
        '当前账号仅剩余唯一登录身份，为避免解除后无法登录，系统已禁止解绑。请先绑定其他渠道后再操作。'
      );
      return;
    }

    setConfirmUnlinkTarget(item);
  };

  const handleConfirmUnlink = async () => {
    if (!confirmUnlinkTarget || isBusy) return;
    if (identities.length <= 1) {
      setConfirmUnlinkTarget(null);
      setError(
        '当前账号仅剩余唯一登录身份，为避免解除后无法登录，系统禁止解绑最后一个身份。'
      );
      return;
    }

    const target = confirmUnlinkTarget;
    setUnlinkingId(target.identityId);
    setError(null);
    setSuccessNotice(null);

    try {
      const nextIdentities = await unlinkAccountIdentity(target.raw);
      setIdentities(nextIdentities);
      setConfirmUnlinkTarget(null);
      setSuccessNotice(`已解除 ${target.providerLabel} 身份绑定。`);
      onIdentityUpdated?.();
    } catch (err) {
      setError(formatSupabaseAuthError(err, 'identity'));
    } finally {
      setUnlinkingId(null);
    }
  };

  if (isMockUser || currentUserId.startsWith('mock-')) {
    return (
      <div className="rounded-2xl bg-[#faf6f0] dark:bg-stone-800/70 border border-[#ebe1d4] dark:border-stone-700 p-4 text-xs text-stone-600 dark:text-stone-300">
        当前处于本地沙盒体验模式，暂不支持在线管理多渠道身份绑定。
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Feedback Banners */}
      <AnimatePresence initial={false}>
        {error && (
          <motion.div
            key="identity-error-banner"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-3.5 text-xs text-rose-800 dark:text-rose-200 font-medium flex items-start gap-2"
          >
            <AlertCircle className="h-4 w-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </motion.div>
        )}

        {successNotice && (
          <motion.div
            key="identity-success-banner"
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200/80 dark:border-emerald-900/60 p-3.5 text-xs text-emerald-900 dark:text-emerald-200 font-medium flex items-start gap-2"
          >
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>{successNotice}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Bound Identities List */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h3 className="text-xs sm:text-sm font-bold text-stone-800 dark:text-stone-100 flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <span>已关联的登录身份（{identities.length}）</span>
            </h3>
            <p className="text-[11px] text-stone-500 dark:text-stone-400">
              同一欲衡阁账号可互通关联多种身份；至少需保留 1 种有效登录渠道
            </p>
          </div>

          <motion.button
            type="button"
            onClick={() => void loadIdentities(true)}
            disabled={loading || refreshing || isBusy}
            whileTap={{ scale: 0.96 }}
            className="min-h-[38px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#e6dccf] dark:border-stone-700 bg-[#faf6f0] dark:bg-stone-800 text-xs font-semibold text-stone-600 dark:text-stone-300 hover:text-stone-900 dark:hover:text-white transition-colors cursor-pointer disabled:opacity-50 shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>刷新状态</span>
          </motion.button>
        </div>

        {loading ? (
          <div className="py-8 flex items-center justify-center gap-2 text-xs text-stone-500 dark:text-stone-400">
            <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
            <span>正在同步账号绑定身份...</span>
          </div>
        ) : identities.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#e2d7c7] dark:border-stone-700 p-6 text-center text-xs text-stone-500 dark:text-stone-400">
            暂未检测到可管理的登录身份记录，请点击右上角「刷新状态」或重新登录。
          </div>
        ) : (
          <div className="divide-y divide-[#efe6d9] dark:divide-stone-800 rounded-2xl border border-[#ebe1d4] dark:border-stone-700/80 bg-[#faf6f0]/75 dark:bg-stone-800/50 overflow-hidden">
            <AnimatePresence initial={false}>
              {identities.map((item) => {
                const isThisUnlinking = unlinkingId === item.identityId;
                const isConfirmingThis =
                  confirmUnlinkTarget?.identityId === item.identityId;
                return (
                  <motion.div
                    key={item.identityId}
                    layout
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ type: 'spring', stiffness: 360, damping: 28 }}
                    className="p-3.5 sm:p-4 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="h-10 w-10 rounded-xl bg-white dark:bg-stone-900 border border-[#e6dccf] dark:border-stone-700 flex items-center justify-center text-stone-800 dark:text-stone-200 shrink-0 shadow-2xs">
                          <ProviderBrandIcon provider={item.provider} className="h-5 w-5" />
                        </div>
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs sm:text-sm font-bold text-stone-900 dark:text-stone-100">
                              {item.providerLabel}
                            </span>
                            {item.displayName && (
                              <span className="text-xs text-stone-500 dark:text-stone-400 truncate max-w-[180px]">
                                · {item.displayName}
                              </span>
                            )}
                          </div>
                          <p className="text-[11px] text-stone-500 dark:text-stone-400 truncate">
                            {item.email || '第三方隐私授权账号'} · 绑定于{' '}
                            {formatIdentityDate(item.createdAt)}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center justify-end shrink-0">
                        {isOnlySingleIdentity ? (
                          <button
                            type="button"
                            onClick={() => handleRequestUnlink(item)}
                            className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-200/80 dark:border-amber-800/50 bg-amber-50/70 dark:bg-amber-950/30 text-[11px] font-semibold text-amber-800 dark:text-amber-300 cursor-not-allowed"
                            title="仅剩唯一登录身份，禁止解除绑定"
                          >
                            <Lock className="h-3.5 w-3.5 shrink-0" />
                            <span>唯一身份已锁定</span>
                          </button>
                        ) : (
                          <motion.button
                            type="button"
                            disabled={isBusy}
                            onClick={() => handleRequestUnlink(item)}
                            whileTap={{ scale: 0.97 }}
                            className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl border border-rose-200/80 dark:border-rose-900/60 bg-white dark:bg-stone-900 hover:bg-rose-50 dark:hover:bg-rose-950/40 text-xs font-bold text-rose-700 dark:text-rose-300 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            {isThisUnlinking ? (
                              <>
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                <span>解绑中...</span>
                              </>
                            ) : (
                              <>
                                <Unlink className="h-3.5 w-3.5" />
                                <span>解除绑定</span>
                              </>
                            )}
                          </motion.button>
                        )}
                      </div>
                    </div>

                    {/* Inline Double-Confirmation Drawer for Unlinking */}
                    <AnimatePresence>
                      {isConfirmingThis && (
                        <motion.div
                          initial={{ opacity: 0, height: 0 }}
                          animate={{ opacity: 1, height: 'auto' }}
                          exit={{ opacity: 0, height: 0 }}
                          transition={{ duration: 0.18 }}
                          className="overflow-hidden"
                        >
                          <div className="rounded-xl bg-rose-50/90 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                            <span className="text-rose-900 dark:text-rose-200 font-medium leading-relaxed">
                              确定要解除 <strong className="font-bold">{item.providerLabel}</strong> 绑定吗？解除后将无法继续使用该渠道登录此账号。
                            </span>
                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={isThisUnlinking}
                                onClick={() => setConfirmUnlinkTarget(null)}
                                className="min-h-[36px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-stone-700 bg-white dark:bg-stone-900 text-stone-700 dark:text-stone-300 font-semibold cursor-pointer"
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                disabled={isThisUnlinking}
                                onClick={handleConfirmUnlink}
                                className="min-h-[36px] px-3.5 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer flex items-center gap-1"
                              >
                                {isThisUnlinking && <Loader2 className="h-3 w-3 animate-spin" />}
                                <span>确认解绑</span>
                              </button>
                            </div>
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        )}

        {/* Single-Identity Safeguard Hint */}
        {!loading && isOnlySingleIdentity && identities.length > 0 && (
          <div className="rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/40 p-3 text-[11px] text-amber-900 dark:text-amber-200 flex items-start gap-2 leading-relaxed">
            <Lock className="h-4 w-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
            <span>
              防误操作保护已生效：您当前仅剩 1 种登录方式。若需解绑当前身份，请先在下方绑定任意其他第三方渠道（或设置独立密码）。
            </span>
          </div>
        )}
      </div>

      {/* Bind New OAuth Channel Section */}
      <div className="pt-2 border-t border-[#efe6d9] dark:border-stone-800 space-y-3">
        <div className="space-y-0.5">
          <h4 className="text-xs sm:text-sm font-bold text-stone-800 dark:text-stone-100 flex items-center gap-1.5">
            <Link2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
            <span>绑定新的第三方身份渠道</span>
          </h4>
          <p className="text-[11px] text-stone-500 dark:text-stone-400">
            绑定 GitHub、Discord 或 Google 后，可通过任意已关联渠道无缝登录当前欲衡阁账号
          </p>
        </div>

        {availableToLink.length === 0 ? (
          <div className="rounded-2xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/50 p-3.5 text-xs text-emerald-900 dark:text-emerald-200 flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>您已完成 Google、GitHub 与 Discord 全部主流第三方渠道绑定！</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {availableToLink.map((provider) => {
              const isLinkingThis = linkingProvider === provider.id;
              return (
                <motion.button
                  key={provider.id}
                  type="button"
                  disabled={isBusy}
                  onClick={() => handleBindProvider(provider.id)}
                  whileHover={isBusy ? undefined : { y: -1 }}
                  whileTap={isBusy ? undefined : { scale: 0.98 }}
                  transition={{ type: 'spring', stiffness: 420, damping: 26 }}
                  className={`min-h-[48px] px-4 py-2.5 rounded-2xl border text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-50 shadow-2xs ${provider.buttonClass}`}
                >
                  {isLinkingThis ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                      <span>前往授权...</span>
                    </>
                  ) : (
                    <>
                      <ProviderBrandIcon provider={provider.id} className="h-4 w-4 shrink-0" />
                      <span>绑定 {provider.label}</span>
                    </>
                  )}
                </motion.button>
              );
            })}
          </div>
        )}

      </div>
    </div>
  );
}
