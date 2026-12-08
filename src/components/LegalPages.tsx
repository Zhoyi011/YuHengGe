import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowLeft,
  BookOpen,
  FileText,
  Moon,
  ShieldCheck,
  Sparkles,
  Sun,
  Eye,
} from 'lucide-react';

export type LegalDocumentType = 'terms' | 'privacy';
type ReadingTone = 'paper' | 'eyecare' | 'ink';

interface LegalSectionItem {
  id: string;
  num: string;
  title: string;
  paragraphs: string[];
  bullets?: string[];
}

interface LegalPagesProps {
  docType: LegalDocumentType;
  onSwitchDoc: (nextDoc: LegalDocumentType) => void;
  onBack: () => void;
  isAuthenticated?: boolean;
}

const EFFECTIVE_DATE = '2026 年 12 月 1 日';
const VERSION_LABEL = 'v2.4 · 正式版';

const TERMS_SECTIONS: LegalSectionItem[] = [
  {
    id: 'terms-01',
    num: '01',
    title: '平台定位与协议接受',
    paragraphs: [
      '「欲衡阁」是一个面向文学创作者与深度阅读爱好者的私密阅读与创作社区（以下简称“本平台”或“欲衡阁”）。本服务条款旨在明确您与欲衡阁之间关于账号注册、内容创作、阅读浏览、互动交流及安全合规的权利与义务。',
      '当您通过邮箱注册、第三方身份授权（包括 Google、GitHub、Discord、Facebook）登录或浏览本平台公开页面时，即视为您已充分阅读、理解并同意受本条款及《欲衡阁隐私政策》的约束。若您未满 18 周岁，请在监护人指导下阅读并遵守未成年人保护约定。',
    ],
  },
  {
    id: 'terms-02',
    num: '02',
    title: '账号安全、多身份绑定与注销规则',
    paragraphs: [
      '您可以通过电子邮箱及强密码，或通过您合法持有的第三方账号（Google、GitHub、Discord、Facebook）登录欲衡阁。在「个人资料设置」的多身份管理中心内，您可按需绑定多个登录渠道或解绑冗余渠道，但系统将保留至少一种有效登录凭证以保障账号可访问性。',
    ],
    bullets: [
      '您应妥善保管登录密码与绑定的第三方账号凭证，不得将账号出借、转让、出租或售卖给他人使用。',
      '若账号或关联邮箱因违反社区规范被封禁，封禁期内禁止通过注册新邮箱或切换第三方授权渠道等方式规避限制。',
      '您可随时在设置中心申请「永久注销账号」。注销一经二次确认完成，您的个人资料、作品、收藏与会话将被彻底清除且不可恢复，原公开引用位置仅展示「已注销用户」状态。',
    ],
  },
  {
    id: 'terms-03',
    num: '03',
    title: '年龄合规与 R18 内容分级制度',
    paragraphs: [
      '欲衡阁实行严格的创作分级与阅读保护制度。创作者在发布作品、连载系列及配置个人创作者标签时，必须如实标注作品是否为「R18」成人向分级内容。',
    ],
    bullets: [
      '未满 18 周岁的用户账号将由系统自动启用强制保护：锁定出生日期修改，并强制开启「过滤 R18 敏感内容」与「自动模糊 R18 封面与配图」，禁止关闭或绕过。',
      '成年用户可在个人偏好中自主开启或关闭安全模式，并可随时通过导航栏「一键安全」按钮即时隐藏敏感视图。',
      '严禁将实质属于 R18 范畴的作品或系列伪装为全年龄向内容发布；经核实「作品系列为 R18 内容但没有标签 R18」者，平台将予以下架、强制补标或限制账号权限处理。',
    ],
  },
  {
    id: 'terms-04',
    num: '04',
    title: '知识产权与私密创作版权声明',
    paragraphs: [
      '您在欲衡阁发布的原创作品、连载企划、短评及「作者的话」等文本与合法授权配图，其著作权及完整署名权归原作者所有。为向您提供展示、目录索引、书架同步及安全备份服务，您授予欲衡阁在社区内部展示与分发该作品的非独占许可。',
      '欲衡阁致力于保护私密创作成果，默认限制非授权批量抓取、未授权右键保存及恶意搬运；未经原作者明确书面许可，任何用户不得将本平台内作品截图扩散、打包转售、用于商业 AI 模型再训练或搬运至其他平台。',
    ],
  },
  {
    id: 'terms-05',
    num: '05',
    title: '社区行为准则与违规治理',
    paragraphs: [
      '为维护沉静、友善、尊重创作边界的阅读氛围，用户在本平台内发表文章、评论、投喂悬赏及私人来信时，不得发布以下内容：',
    ],
    bullets: [
      '违反适用法律法规、危害国家与公共安全、侵害未成年人身心健康或涉及现实暴力侵害的极端内容；',
      '针对他人的恶意骚扰、人肉搜索、隐私曝光（挂人/网暴）、诽谤攻击或诈骗引流信息；',
      '盗版抄袭他人作品、恶意刷榜刷评、利用自动化脚本攻击或试图绕过平台权限与封禁校验的行为。',
    ],
  },
  {
    id: 'terms-06',
    num: '06',
    title: '服务变更、免责说明与条款修订',
    paragraphs: [
      '我们将持续优化阅读体验与跨端客户端服务（Web、Desktop 及 Android 客户端）。因系统维护、网络故障或不可抗力导致的短暂服务中断，平台将尽力提前通知或及时恢复，但不承担超出法律规定范围的间接损失赔偿。',
      '若本条款发生实质性修订，我们将在更新日志及登录/设置入口显著提示；修订生效后您继续使用欲衡阁服务，即表示您接受更新后的条款。',
    ],
  },
];

const PRIVACY_SECTIONS: LegalSectionItem[] = [
  {
    id: 'privacy-01',
    num: '01',
    title: '隐私保护理念：最小化与私密优先',
    paragraphs: [
      '欲衡阁深知阅读记录与私密创作对用户的敏感性与个人价值。我们秉持「数据最小化、用途透明、默认防护」的原则，仅收集为提供阅读社区核心功能所必需的最小数据集，绝不将您的个人阅读偏好或邮箱出售给任何第三方广告商。',
    ],
  },
  {
    id: 'privacy-02',
    num: '02',
    title: '我们收集的信息范围',
    paragraphs: [
      '当您使用欲衡阁时，我们仅在您主动提供或完成授权的前提下处理以下信息：',
    ],
    bullets: [
      '身份与认证信息：电子邮箱地址、加密存储的密码凭证，以及您在授权或绑定 Google、GitHub、Discord、Facebook 账号时，由对应服务商依据最小授权范围返回的公开用户 ID、昵称、邮箱（若授权提供）与头像地址，仅用于创建、识别与互通您的欲衡阁账户身份（我们绝不会获取您的第三方平台密码、私密动态或好友通讯录）。',
      '个人资料与合规信息：社区昵称、头像、出生日期（仅用于年龄合规判定与未成年人 R18 过滤锁定）、创作者标签及「作者的话」配置。',
      '阅读与互动数据：您主动发布的文章、系列、书架收藏、阅读进度、打卡记录、私信及举报凭证（如自愿上传的证据截图）。',
      '必要运行信息：用于多端（浏览器 / Electron / Capacitor）保持安全会话的本地存储令牌及必要的防滥用安全校验日志。',
    ],
  },
  {
    id: 'privacy-03',
    num: '03',
    title: '多身份关联与第三方认证安全',
    paragraphs: [
      '我们采用基于 Supabase Auth 的 PKCE 安全授权流程处理您的第三方登录及多身份绑定。当您在「账号安全与身份管理」中绑定或解绑 GitHub、Discord、Google、Facebook 账号时，授权交互直接与对应身份提供商完成，令牌通过端到端 HTTPS 通道传输。',
      '您可随时查看账号下已绑定的所有登录渠道，并在保留至少一种备用登录方式的前提下自主解除绑定。',
    ],
  },
  {
    id: 'privacy-04',
    num: '04',
    title: '智能辅助功能的数据处理说明',
    paragraphs: [
      '当您主动触发智能客服问答、写作片段润色、标题建议或历史更新总结功能时，仅您当下提交的上下文文本会通过受保护的服务端安全中转接口发送至模型推理服务以实时生成反馈；您的私密阅读历史、未提交草稿与账户隐私字段不会被主动上传或用于公开训练。',
    ],
  },
  {
    id: 'privacy-05',
    num: '05',
    title: '数据存储、传输加密与权限隔离',
    paragraphs: [
      '您的核心资料与互动数据托管于受行级安全策略（RLS）严格保护的云端数据库，图片资源通过加密签名渠道托管于媒体存储服务。',
      '除非获得您的明确同意，或依法响应具有管辖权的司法/行政机关合法程序，或为制止针对平台安全的严重欺诈与违法侵害，欲衡阁不会向任何无关第三方披露您的身份或私密记录。',
    ],
  },
  {
    id: 'privacy-06',
    num: '06',
    title: '您的隐私控制权与永久注销机制',
    paragraphs: [
      '您对自己在欲衡阁的个人数据拥有完整的知情权、更正权与删除权：',
    ],
    bullets: [
      '更正与管理：您可在「个人资料设置」中随时修改昵称、头像、换绑安全邮箱、调整 R18 过滤及封面模糊策略。',
      '永久销毁（被遗忘权）：使用设置页中的「注销账号」功能，系统将在二次风险确认后清理您的个人档案、邮箱、生日、书架、历史与创作数据，并立即撤销全部登录会话。',
      '联系与申诉：若您对隐私保护或数据清理有任何疑问，可通过平台「智能客服 / 站务来信」与管理员取得联系。',
    ],
  },
];

export default function LegalPages({
  docType,
  onSwitchDoc,
  onBack,
  isAuthenticated = false,
}: LegalPagesProps) {
  const [tone, setTone] = useState<ReadingTone>('paper');
  const [activeAnchor, setActiveAnchor] = useState<string | null>(null);

  const sections = useMemo(
    () => (docType === 'terms' ? TERMS_SECTIONS : PRIVACY_SECTIONS),
    [docType]
  );

  const pageMeta =
    docType === 'terms'
      ? {
          kicker: 'YUHENGGE CHARTER · SERVICE TERMS',
          title: '欲衡阁服务条款',
          subtitle: '面向私密阅读与创作社区的平台守则、分级合规约定与账户权责说明',
        }
      : {
          kicker: 'YUHENGGE PRIVACY · DATA PROTECTION',
          title: '欲衡阁隐私政策',
          subtitle: '关于身份认证、多渠道关联、私密阅读数据保护与永久注销权利的透明承诺',
        };

  const toneClasses: Record<
    ReadingTone,
    {
      pageBg: string;
      headerBg: string;
      paperBg: string;
      sidebarBg: string;
      border: string;
      heading: string;
      body: string;
      muted: string;
      accentText: string;
      pillBg: string;
    }
  > = {
    paper: {
      pageBg: 'bg-[#f7f3eb] dark:bg-stone-950',
      headerBg: 'bg-[#fdfaf6]/90 dark:bg-stone-900/90',
      paperBg: 'bg-[#fdfaf6] dark:bg-stone-900/95',
      sidebarBg: 'bg-[#faf6f0]/90 dark:bg-stone-900/80',
      border: 'border-[#e6dccd] dark:border-stone-800',
      heading: 'text-[#1c1917] dark:text-stone-100',
      body: 'text-[#3f3a34] dark:text-stone-300',
      muted: 'text-[#78716c] dark:text-stone-400',
      accentText: 'text-[#7c2d12] dark:text-amber-300',
      pillBg: 'bg-[#efe7da] dark:bg-stone-800',
    },
    eyecare: {
      pageBg: 'bg-[#edf2e6] dark:bg-stone-950',
      headerBg: 'bg-[#f3f7ed]/90 dark:bg-stone-900/90',
      paperBg: 'bg-[#f5f8f0] dark:bg-stone-900/95',
      sidebarBg: 'bg-[#ecf2e3]/90 dark:bg-stone-900/80',
      border: 'border-[#d4dec8] dark:border-stone-800',
      heading: 'text-[#1e291d] dark:text-stone-100',
      body: 'text-[#313e30] dark:text-stone-300',
      muted: 'text-[#5c6b5a] dark:text-stone-400',
      accentText: 'text-[#285e3a] dark:text-emerald-300',
      pillBg: 'bg-[#dfe8d4] dark:bg-stone-800',
    },
    ink: {
      pageBg: 'bg-[#171513]',
      headerBg: 'bg-[#1f1c19]/92',
      paperBg: 'bg-[#211e1a]',
      sidebarBg: 'bg-[#1b1815]',
      border: 'border-[#332d27]',
      heading: 'text-[#f2ece1]',
      body: 'text-[#cfc7ba]',
      muted: 'text-[#9a9082]',
      accentText: 'text-[#e0b879]',
      pillBg: 'bg-[#2c2722]',
    },
  };

  const palette = toneClasses[tone];

  const handleScrollToSection = (id: string) => {
    setActiveAnchor(id);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div
      className={`min-h-dvh transition-colors duration-300 ${palette.pageBg} ${palette.body} pb-safe`}
    >
      {/* Top Editorial Utility Bar */}
      <header
        className={`sticky top-0 z-30 backdrop-blur-md border-b ${palette.headerBg} ${palette.border} pt-safe`}
      >
        <div className="max-w-5xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-4">
          <motion.button
            type="button"
            onClick={onBack}
            whileHover={{ x: -2 }}
            whileTap={{ scale: 0.97 }}
            className={`min-h-[44px] inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-colors cursor-pointer shrink-0 ${palette.heading} hover:bg-black/5 dark:hover:bg-white/5`}
          >
            <ArrowLeft className="h-4 w-4" />
            <span>{isAuthenticated ? '返回上一页' : '返回登录页'}</span>
          </motion.button>

          {/* Terms / Privacy Segmented Switch */}
          <div
            className={`inline-flex items-center p-1 rounded-xl border ${palette.border} ${palette.pillBg} relative`}
            role="tablist"
            aria-label="法律文档切换"
          >
            {(
              [
                { id: 'terms', label: '服务条款', icon: <FileText className="h-3.5 w-3.5" /> },
                { id: 'privacy', label: '隐私政策', icon: <ShieldCheck className="h-3.5 w-3.5" /> },
              ] as const
            ).map((item) => {
              const active = docType === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onSwitchDoc(item.id)}
                  className={`relative z-10 min-h-[36px] px-3 sm:px-4 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                    active ? palette.heading : palette.muted
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="legal-doc-switch-pill"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className={`absolute inset-0 rounded-lg shadow-2xs -z-10 ${palette.paperBg} border ${palette.border}`}
                    />
                  )}
                  {item.icon}
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          {/* Reading Tone Switcher */}
          <div
            className={`hidden sm:inline-flex items-center gap-1 p-1 rounded-xl border ${palette.border} ${palette.pillBg}`}
            aria-label="阅读纸色切换"
          >
            {(
              [
                { id: 'paper', label: '暖纸', icon: <Sun className="h-3.5 w-3.5" /> },
                { id: 'eyecare', label: '护眼', icon: <Eye className="h-3.5 w-3.5" /> },
                { id: 'ink', label: '夜墨', icon: <Moon className="h-3.5 w-3.5" /> },
              ] as const
            ).map((opt) => {
              const active = tone === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTone(opt.id)}
                  title={`切换为${opt.label}模式`}
                  className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1 transition-all cursor-pointer ${
                    active
                      ? `${palette.paperBg} ${palette.heading} shadow-2xs`
                      : `${palette.muted} hover:opacity-90`
                  }`}
                >
                  {opt.icon}
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="max-w-5xl mx-auto px-3 sm:px-6 py-6 sm:py-10">
        {/* Mobile Reading Tone Quick Selector */}
        <div className="sm:hidden flex items-center justify-end gap-1.5 mb-4">
          {(
            [
              { id: 'paper', label: '书卷暖白', icon: <Sun className="h-3.5 w-3.5" /> },
              { id: 'eyecare', label: '雅致护眼', icon: <Eye className="h-3.5 w-3.5" /> },
              { id: 'ink', label: '深墨夜读', icon: <Moon className="h-3.5 w-3.5" /> },
            ] as const
          ).map((opt) => {
            const active = tone === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTone(opt.id)}
                className={`min-h-[36px] px-2.5 py-1 rounded-xl border text-[11px] font-semibold flex items-center gap-1 cursor-pointer ${
                  active
                    ? `${palette.paperBg} ${palette.heading} ${palette.border} shadow-2xs`
                    : `${palette.pillBg} ${palette.muted} border-transparent`
                }`}
              >
                {opt.icon}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[220px_1fr] gap-6 lg:gap-8 items-start">
          {/* Desktop Sticky Chapter Index */}
          <aside
            className={`hidden lg:block sticky top-24 rounded-2xl border p-4 ${palette.sidebarBg} ${palette.border}`}
          >
            <div className="flex items-center gap-2 pb-3 mb-3 border-b border-current/10">
              <BookOpen className={`h-4 w-4 ${palette.accentText}`} />
              <span className={`text-xs font-bold tracking-wider ${palette.heading}`}>
                条款目录索引
              </span>
            </div>
            <nav className="space-y-1">
              {sections.map((sec) => {
                const isFocused = activeAnchor === sec.id;
                return (
                  <button
                    key={sec.id}
                    type="button"
                    onClick={() => handleScrollToSection(sec.id)}
                    className={`w-full text-left px-2.5 py-2 rounded-xl text-xs transition-colors flex items-start gap-2 cursor-pointer ${
                      isFocused
                        ? `${palette.paperBg} ${palette.heading} font-bold border ${palette.border}`
                        : `${palette.muted} hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/5`
                    }`}
                  >
                    <span className={`font-mono text-[11px] shrink-0 ${palette.accentText}`}>
                      {sec.num}
                    </span>
                    <span className="leading-snug">{sec.title}</span>
                  </button>
                );
              })}
            </nav>
            <div className={`mt-4 pt-3 border-t border-current/10 text-[11px] space-y-1 ${palette.muted}`}>
              <div>生效日期：{EFFECTIVE_DATE}</div>
              <div>当前版本：{VERSION_LABEL}</div>
            </div>
          </aside>

          {/* Editorial Document Sheet */}
          <AnimatePresence mode="wait" initial={false}>
            <motion.article
              key={docType}
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              className={`rounded-3xl border shadow-sm px-5 py-7 sm:px-10 sm:py-11 ${palette.paperBg} ${palette.border}`}
            >
              {/* Document Header */}
              <header className={`pb-7 mb-8 border-b ${palette.border} space-y-3`}>
                <p className={`text-[11px] font-sans font-semibold uppercase tracking-[0.18em] ${palette.muted}`}>
                  {pageMeta.kicker}
                </p>
                <h1 className={`font-serif text-2xl sm:text-4xl font-bold tracking-tight ${palette.heading}`}>
                  {pageMeta.title}
                </h1>
                <p className={`text-sm leading-relaxed max-w-2xl ${palette.muted}`}>
                  {pageMeta.subtitle}
                </p>

                <dl className={`pt-3 flex flex-wrap gap-x-6 gap-y-2 text-xs ${palette.muted}`}>
                  <div className="flex items-center gap-1.5">
                    <dt className="font-semibold">适用社区：</dt>
                    <dd>欲衡阁（私密阅读与创作社区）</dd>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <dt className="font-semibold">生效日期：</dt>
                    <dd>{EFFECTIVE_DATE}</dd>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <dt className="font-semibold">文档版本：</dt>
                    <dd className="font-mono">{VERSION_LABEL}</dd>
                  </div>
                </dl>
              </header>

              {/* Editorial Prose Sections */}
              <div className="max-w-2xl space-y-9">
                {sections.map((section, idx) => (
                  <motion.section
                    key={section.id}
                    id={section.id}
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{
                      duration: 0.22,
                      delay: Math.min(idx * 0.035, 0.2),
                      ease: [0.16, 1, 0.3, 1],
                    }}
                    className={`scroll-mt-24 pb-8 border-b last:border-b-0 last:pb-0 ${palette.border} space-y-3.5`}
                  >
                    <div className="flex items-baseline gap-2.5">
                      <span className={`font-mono text-xs font-semibold tracking-wider ${palette.accentText}`}>
                        {section.num} /
                      </span>
                      <h2 className={`font-serif text-lg sm:text-xl font-bold tracking-tight ${palette.heading}`}>
                        {section.title}
                      </h2>
                    </div>

                    <div className="space-y-3 text-sm sm:text-[15px] leading-[1.85]">
                      {section.paragraphs.map((p, pIdx) => (
                        <p key={pIdx}>{p}</p>
                      ))}
                    </div>

                    {section.bullets && section.bullets.length > 0 && (
                      <ul className="space-y-2.5 pl-5 list-disc text-sm leading-[1.8] pt-1">
                        {section.bullets.map((bullet, bIdx) => (
                          <li key={bIdx}>{bullet}</li>
                        ))}
                      </ul>
                    )}
                  </motion.section>
                ))}
              </div>

              {/* Editorial Footer Sign-off */}
              <footer className={`mt-10 pt-6 border-t ${palette.border} flex flex-col sm:flex-row sm:items-center justify-between gap-4`}>
                <div className="flex items-center gap-2 text-xs">
                  <Sparkles className={`h-4 w-4 shrink-0 ${palette.accentText}`} />
                  <span className={palette.muted}>
                    欲衡阁坚持暖纸阅读美学与私密安全保障，感谢您的信任与同行。
                  </span>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => onSwitchDoc(docType === 'terms' ? 'privacy' : 'terms')}
                    className={`min-h-[40px] px-4 py-2 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${palette.border} ${palette.heading} hover:bg-black/5 dark:hover:bg-white/5`}
                  >
                    {docType === 'terms' ? '阅读《隐私政策》 →' : '阅读《服务条款》 →'}
                  </button>
                </div>
              </footer>
            </motion.article>
          </AnimatePresence>
        </div>
      </main>
    </div>
  );
}
