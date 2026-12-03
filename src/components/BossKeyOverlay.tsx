import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Shield, ExternalLink, RefreshCw, X, FileText, Search, Globe, ChevronRight, BookOpen } from 'lucide-react';
import { useOverlayBackHandler } from '../utils/backNavigation';

interface BossKeyOverlayProps {
  isOpen: boolean;
  onClose: () => void;
}

export default function BossKeyOverlay({ isOpen, onClose }: BossKeyOverlayProps) {
  const [activeDoc, setActiveDoc] = useState<'wiki' | 'rfc' | 'react'>('wiki');
  const [searchQuery, setSearchQuery] = useState('Quantum computing and state superposition');
  const [clockTime, setClockTime] = useState('');

  useOverlayBackHandler(isOpen, onClose, { closeOnEscape: true });

  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setClockTime(now.toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.1 }}
        className="fixed inset-0 z-[999999] bg-[#f8f9fa] text-[#202122] font-sans overflow-y-auto select-text allow-copy"
        id="boss-key-camouflage-shell"
      >
        {/* Top Browser / Fake Wiki Navigation Bar */}
        <header className="sticky top-0 z-50 bg-[#ffffff] border-b border-[#a2a9b1] px-4 py-2 flex items-center justify-between shadow-2xs">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5 text-[#202122] font-serif font-bold text-lg tracking-tight">
              <span className="text-2xl font-serif">W</span>
              <div className="flex flex-col text-[10px] font-sans leading-tight">
                <span className="font-bold uppercase tracking-wider text-[#54595d]">WIKIPEDIA</span>
                <span className="text-[#72777d]">The Free Encyclopedia</span>
              </div>
            </div>

            <div className="h-5 w-px bg-[#a2a9b1] mx-2 hidden sm:block" />

            <div className="hidden sm:flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveDoc('wiki')}
                className={`px-2.5 py-1 text-xs rounded transition-colors ${
                  activeDoc === 'wiki' ? 'bg-[#eaecf0] font-bold text-[#000000]' : 'text-[#3366cc] hover:underline'
                }`}
              >
                Article
              </button>
              <button
                type="button"
                onClick={() => setActiveDoc('rfc')}
                className={`px-2.5 py-1 text-xs rounded transition-colors ${
                  activeDoc === 'rfc' ? 'bg-[#eaecf0] font-bold text-[#000000]' : 'text-[#3366cc] hover:underline'
                }`}
              >
                IETF RFC 9110 (HTTP Spec)
              </button>
              <button
                type="button"
                onClick={() => setActiveDoc('react')}
                className={`px-2.5 py-1 text-xs rounded transition-colors ${
                  activeDoc === 'react' ? 'bg-[#eaecf0] font-bold text-[#000000]' : 'text-[#3366cc] hover:underline'
                }`}
              >
                Kernel Synchronization Architecture
              </button>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Fake Search */}
            <div className="relative hidden md:block w-72">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-[#f8f9fa] border border-[#a2a9b1] rounded px-3 py-1 text-xs text-[#202122] focus:outline-none focus:border-[#3366cc]"
                placeholder="Search Wikipedia..."
              />
              <Search className="absolute right-2.5 top-1.5 h-3.5 w-3.5 text-[#72777d]" />
            </div>

            {/* Quick Status and Hotkey hint */}
            <div className="flex items-center gap-2 text-[11px] text-[#72777d] font-mono bg-[#f8f9fa] px-2.5 py-1 rounded border border-[#c8ccd1]">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
              <span>{clockTime || '14:20:00'} UTC</span>
              <span className="hidden lg:inline text-[#a2a9b1]">|</span>
              <span className="hidden lg:inline text-[#54595d]">快捷键 [Alt+Shift+P] 或 Esc 恢复</span>
            </div>

            {/* Close Button */}
            <button
              onClick={onClose}
              title="退出防窥模式 (Alt+Shift+P)"
              className="p-1.5 text-[#72777d] hover:text-[#202122] hover:bg-[#eaecf0] rounded transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* Content Body */}
        <div className="max-w-5xl mx-auto px-6 py-8 flex flex-col md:flex-row gap-8">
          {/* Main Wikipedia Document View */}
          {activeDoc === 'wiki' && (
            <main className="flex-1 space-y-6">
              <div className="border-b border-[#a2a9b1] pb-2">
                <h1 className="text-3xl font-serif text-[#000000] tracking-tight">Quantum computing</h1>
                <p className="text-xs text-[#54595d] mt-1 italic">From Wikipedia, the free encyclopedia</p>
              </div>

              <div className="bg-[#f8f9fa] border border-[#c8ccd1] p-3 text-xs text-[#54595d] flex items-center justify-between">
                <div>
                  This article is about computing using quantum-mechanical phenomena. For other uses, see Quantum (disambiguation).
                </div>
                <div className="text-[10px] text-[#72777d] font-mono">Status: Verified & Peer-reviewed</div>
              </div>

              <div className="space-y-4 text-[14px] leading-[1.65] text-[#202122] font-sans">
                <p>
                  <strong>Quantum computing</strong> is a rapidly-emerging technology that harnesses the laws of quantum mechanics to solve problems too complex for classical computers. Classical computers, which include smartphones and supercomputers, encode information in binary bits that can either be 0s or 1s. In contrast, quantum computers encode information in <strong>qubits</strong>, which can exist in multidimensional states of superposition.
                </p>

                <p>
                  Because of quantum superposition and entanglement, an array of <i>N</i> qubits can simultaneously represent a superposition of 2<sup><i>N</i></sup> states. When quantum processors perform unitary transformations on these entangled states, computation scales exponentially with each qubit added, yielding massive computational advantages in polynomial time algorithms such as <strong>Shor's algorithm</strong> and <strong>Grover's search algorithm</strong>.
                </p>

                <div className="p-4 bg-white border border-[#a2a9b1] rounded space-y-2 text-xs font-mono">
                  <div className="text-[#3366cc] font-bold">// Quantum Circuit State Vector Representation</div>
                  <div>|ψ⟩ = α|0⟩ + β|1⟩, where |α|² + |β|² = 1</div>
                  <div className="text-[#54595d]">H = (1/√2) [ [1,  1], [1, -1] ]  // Hadamard Superposition Gate</div>
                  <div className="text-[#008000]">CNOT = [ [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 0, 1], [0, 0, 1, 0] ]</div>
                </div>

                <h2 className="text-xl font-serif font-bold text-[#000000] border-b border-[#a2a9b1] pb-1 pt-4">
                  1. Superconducting Transmon Qubits and Decoherence
                </h2>
                <p>
                  Superconducting quantum computing relies on Josephson junctions embedded in superconducting circuits chilled to millikelvin temperatures by dilution refrigerators. The primary technical bottleneck in scaling quantum hardware is <em>quantum decoherence</em> caused by thermal fluctuation, flux noise, and cosmic radiation, requiring rigorous surface code quantum error correction (QEC) protocols.
                </p>

                <h2 className="text-xl font-serif font-bold text-[#000000] border-b border-[#a2a9b1] pb-1 pt-4">
                  2. Quantum Algorithms and Cryptographic Implications
                </h2>
                <p>
                  As fault-tolerant quantum computers (FTQC) mature, asymmetric cryptographic algorithms based on integer factorization (such as RSA-2048) and discrete logarithms (ECDSA) will become vulnerable. NIST has subsequently finalized Post-Quantum Cryptography (PQC) standards, transitioning critical infrastructure toward lattice-based schemes like ML-KEM (Kyber) and ML-DSA (Dilithium).
                </p>
              </div>
            </main>
          )}

          {/* RFC 9110 View */}
          {activeDoc === 'rfc' && (
            <main className="flex-1 space-y-4 font-mono text-xs leading-relaxed text-[#202122] bg-white p-6 border border-[#a2a9b1] shadow-2xs">
              <div className="border-b border-[#c8ccd1] pb-3 text-center space-y-1">
                <div className="font-bold text-sm">Internet Engineering Task Force (IETF) - RFC 9110</div>
                <div className="text-[#54595d]">HTTP Semantics & Architecture Standard</div>
                <div className="text-[10px] text-[#72777d]">Category: Standards Track | June 2022 | ISSN: 2070-1721</div>
              </div>

              <div className="space-y-3 pt-2">
                <p className="font-bold text-[#3366cc]">9.3. Method Definitions</p>
                <p>
                  9.3.1. GET: The GET method requests transfer of a current selected representation for the target resource. GET is the primary mechanism of information retrieval and the focus of almost all performance optimizations.
                </p>
                <p>
                  9.3.4. PUT: The PUT method requests that the state of the target resource be created or replaced with the state defined by the representation enclosed in the request message content.
                </p>
                <p>
                  9.3.8. TRACE: The TRACE method requests a remote, application-level loop-back of the request message.
                </p>
                <div className="bg-[#f8f9fa] p-3 border border-[#c8ccd1] text-[11px]">
                  <code>
                    HTTP/1.1 200 OK<br/>
                    Content-Type: application/json; charset=utf-8<br/>
                    Cache-Control: max-age=3600, public<br/>
                    Strict-Transport-Security: max-age=31536000; includeSubDomains<br/>
                    X-Content-Type-Options: nosniff
                  </code>
                </div>
              </div>
            </main>
          )}

          {/* React / Kernel View */}
          {activeDoc === 'react' && (
            <main className="flex-1 space-y-4 font-mono text-xs leading-relaxed text-[#202122] bg-white p-6 border border-[#a2a9b1] shadow-2xs">
              <div className="border-b border-[#c8ccd1] pb-3">
                <h2 className="text-base font-bold text-[#000000]">Linux Kernel Subsystem & Concurrency Model (SMP)</h2>
                <div className="text-[10px] text-[#72777d]">Documentation/kernel-architecture/smp-locks.txt</div>
              </div>

              <p>
                To avoid race conditions when multiple cores access shared page tables simultaneously, the kernel implements lockless RCU (Read-Copy-Update) alongside read-write spinlocks.
              </p>

              <pre className="bg-[#f8f9fa] p-4 border border-[#c8ccd1] overflow-x-auto text-[11px]">
{`static inline void spin_lock_irqsave(spinlock_t *lock, unsigned long flags)
{
    raw_spin_lock_irqsave(&lock->rlock, flags);
}

static inline void spin_unlock_irqrestore(spinlock_t *lock, unsigned long flags)
{
    raw_spin_unlock_irqrestore(&lock->rlock, flags);
}`}
              </pre>
            </main>
          )}

          {/* Right Sidebar: Wiki Info Box */}
          <aside className="w-full md:w-64 shrink-0 space-y-4">
            <div className="bg-[#f8f9fa] border border-[#a2a9b1] p-3 text-xs space-y-3">
              <div className="text-center font-bold text-sm border-b border-[#c8ccd1] pb-2 text-[#000000]">
                Technical Reference
              </div>
              <div className="space-y-1.5 text-[11px] text-[#54595d]">
                <div className="flex justify-between">
                  <span className="font-semibold text-[#202122]">Discipline:</span>
                  <span>Computer Science</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-semibold text-[#202122]">Architecture:</span>
                  <span>x86-64 / ARMv8 / QPU</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-semibold text-[#202122]">Language:</span>
                  <span>C++ / Rust / Q#</span>
                </div>
                <div className="flex justify-between">
                  <span className="font-semibold text-[#202122]">Protocol:</span>
                  <span>TCP/IP, gRPC, TLS 1.3</span>
                </div>
              </div>

              <div className="pt-2 border-t border-[#c8ccd1]">
                <button
                  type="button"
                  onClick={onClose}
                  className="w-full py-2 bg-[#eaecf0] hover:bg-[#c8ccd1] text-[#202122] font-bold rounded text-xs transition-colors cursor-pointer border border-[#a2a9b1]"
                >
                  安全返回应用 (Alt+Shift+P)
                </button>
              </div>
            </div>

            <div className="bg-white border border-[#c8ccd1] p-3 text-xs space-y-2">
              <div className="font-bold text-[#54595d] uppercase text-[10px] tracking-wider">Quick Navigation</div>
              <ul className="space-y-1 text-[#3366cc] text-[11px]">
                <li className="hover:underline cursor-pointer">› Qubit Physical Implementations</li>
                <li className="hover:underline cursor-pointer">› Fault-tolerant Surface Codes</li>
                <li className="hover:underline cursor-pointer">› Continuous-variable Optics</li>
                <li className="hover:underline cursor-pointer">› Quantum Supremacy Benchmark</li>
              </ul>
            </div>
          </aside>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
