'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Paperclip,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useWorkbench } from '@/context/WorkbenchContext';
import { ToolShell } from '@/components/tool/ToolShell';
import { PHISHING_SCENARIOS } from '@/data/samples';

export const PhishingSimulatorPage: React.FC = () => {
  const { logActivity } = useWorkbench();
  const [scenarioIdx, setScenarioIdx] = useState(0);
  const [verdicts, setVerdicts] = useState<Record<string, 'phish' | 'legit'>>({});
  const [inspectLink, setInspectLink] = useState(false);

  const scenario = PHISHING_SCENARIOS[scenarioIdx];
  const chosen = verdicts[scenario.id];
  const isCorrect =
    chosen !== undefined &&
    ((chosen === 'phish' && scenario.isPhishing) ||
      (chosen === 'legit' && !scenario.isPhishing));

  const submitVerdict = (v: 'phish' | 'legit') => {
    setVerdicts((prev) => ({ ...prev, [scenario.id]: v }));
    const right = (v === 'phish') === scenario.isPhishing;
    logActivity({
      toolId: 'phishing-simulator',
      target: scenario.title,
      result: right ? 'Correct triage verdict' : 'Missed phishing clue (reviewed)',
      status: right ? 'ok' : 'warn',
    });
  };

  const correctCount = PHISHING_SCENARIOS.filter((s) => {
    const v = verdicts[s.id];
    return v && (v === 'phish') === s.isPhishing;
  }).length;

  return (
    <ToolShell
      toolId="phishing-simulator"
      onReset={() => {
        setVerdicts({});
        setInspectLink(false);
      }}
    >
      <div className="space-y-4">
        <div className="bg-[#F5C451]/10 border border-[#F5C451]/35 rounded-[4px] px-4 py-2.5 flex items-center gap-2.5 text-xs text-[#F5C451]">
          <Info className="w-4 h-4 shrink-0" />
          <span>
            <strong>Defensive Awareness Lab:</strong> Educational email triage training only. Links are defanged and no credentials are ever collected or transmitted.
          </span>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5 font-mono text-xs">
            {PHISHING_SCENARIOS.map((s, idx) => {
              const v = verdicts[s.id];
              const ok = v && (v === 'phish') === s.isPhishing;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    setScenarioIdx(idx);
                    setInspectLink(false);
                  }}
                  className={`px-3 py-1.5 rounded-[3px] border cursor-pointer transition-colors inline-flex items-center gap-1.5 ${
                    scenarioIdx === idx
                      ? 'bg-[#121815] border-[#A3FF6F]/60 text-[#E6F0E8]'
                      : 'bg-[#080A09] border-[#1F2A23] text-[#84958B] hover:text-[#E6F0E8]'
                  }`}
                >
                  <span>Case 0{idx + 1}</span>
                  {v && (
                    <span className={`w-1.5 h-1.5 rounded-full ${ok ? 'bg-[#A3FF6F]' : 'bg-[#FF5555]'}`} />
                  )}
                </button>
              );
            })}
          </div>
          <div className="text-xs font-mono text-[#84958B] tabular-nums">
            Score:{' '}
            <span className="text-[#A3FF6F] font-semibold">
              {correctCount}/{Object.keys(verdicts).length || PHISHING_SCENARIOS.length}
            </span>{' '}
            ({scenario.difficulty})
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 bg-[#0C100E] border border-[#1F2A23] rounded-[4px] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#1F2A23] bg-[#080A09] space-y-1.5 font-mono text-[11px]">
              <div className="text-sm font-sans font-semibold text-[#E6F0E8]">{scenario.subject}</div>
              <div className="text-[#84958B]">
                From: <span className="text-[#E6F0E8]">{scenario.fromName}</span>{' '}
                <span className="text-[#45D6FF]">&lt;{scenario.fromEmail}&gt;</span>
              </div>
              <div className="text-[#84958B]">
                Reply-To: <span className="text-[#E6F0E8]">&lt;{scenario.replyTo}&gt;</span>
              </div>
              <div className="text-[#84958B]">Date: {scenario.date}</div>
            </div>

            <div className="p-5 space-y-3.5 text-sm text-[#E6F0E8]/90 leading-relaxed">
              {scenario.bodyParagraphs.map((p, i) => (
                <p key={i} className="text-[13px]">{p}</p>
              ))}

              <div className="pt-2">
                <button
                  type="button"
                  onMouseEnter={() => setInspectLink(true)}
                  onClick={() => setInspectLink((v) => !v)}
                  className="px-3.5 py-2 text-xs font-mono bg-[#080A09] border border-[#45D6FF]/45 text-[#45D6FF] rounded-[3px] cursor-pointer hover:bg-[#121815]"
                >
                  [Inspect Link] {scenario.previewLinkText}
                </button>
                {inspectLink && (
                  <div className="mt-2 px-3 py-2 bg-[#030404] border border-[#1F2A23] rounded-[3px] font-mono text-[11px] break-all">
                    <span className="text-[#84958B]">Defanged target URL: </span>
                    <span className="text-[#F5C451]">{scenario.previewLinkHref}</span>
                  </div>
                )}
              </div>

              {scenario.attachment && (
                <div className="inline-flex items-center gap-2 px-3 py-2 bg-[#080A09] border border-[#1F2A23] rounded-[3px] font-mono text-[11px] text-[#E6F0E8]">
                  <Paperclip className="w-3.5 h-3.5 text-[#F5C451]" />
                  <span>{scenario.attachment}</span>
                  <span className="text-[9px] text-[#84958B]">(inert preview)</span>
                </div>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-[#1F2A23] bg-[#080A09] flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-mono text-[#84958B]">Your triage verdict:</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => submitVerdict('phish')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono font-semibold rounded-[3px] border cursor-pointer transition-colors ${
                    chosen === 'phish'
                      ? 'bg-[#FF5555] text-[#030404] border-[#FF5555]'
                      : 'bg-[#0C100E] text-[#FF5555] border-[#FF5555]/45 hover:bg-[#FF5555]/15'
                  }`}
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Flag Phishing</span>
                </button>
                <button
                  type="button"
                  onClick={() => submitVerdict('legit')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-mono font-semibold rounded-[3px] border cursor-pointer transition-colors ${
                    chosen === 'legit'
                      ? 'bg-[#A3FF6F] text-[#030404] border-[#A3FF6F]'
                      : 'bg-[#0C100E] text-[#A3FF6F] border-[#A3FF6F]/45 hover:bg-[#A3FF6F]/15'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Mark Legitimate</span>
                </button>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 bg-[#0C100E] border border-[#1F2A23] rounded-[4px] p-4 flex flex-col justify-between">
            {!chosen ? (
              <div className="py-12 text-center space-y-2 my-auto">
                <ShieldCheck className="w-6 h-6 mx-auto text-[#84958B]" />
                <div className="text-xs font-mono text-[#E6F0E8]">
                  Inspect headers, sender, Reply-To, and link preview
                </div>
                <p className="text-xs text-[#84958B] max-w-xs mx-auto">
                  Hover or click the preview link inside the email to inspect its true defanged destination, then record your verdict.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div
                  className={`p-3 rounded-[3px] border font-mono text-xs ${
                    isCorrect
                      ? 'bg-[#A3FF6F]/10 border-[#A3FF6F]/45 text-[#A3FF6F]'
                      : 'bg-[#FF5555]/10 border-[#FF5555]/45 text-[#FF5555]'
                  }`}
                >
                  {isCorrect ? '✓ CORRECT CLASSIFICATION' : '✗ MISCLASSIFIED'} — This email is{' '}
                  <strong>{scenario.isPhishing ? 'PHISHING' : 'LEGITIMATE'}</strong>.
                </div>
                <div className="space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-[#84958B]">
                    Indicator Breakdown
                  </div>
                  {scenario.clues.map((clue) => (
                    <div key={clue.id} className="p-2.5 bg-[#080A09] border border-[#1F2A23] rounded-[3px] flex items-start gap-2">
                      {clue.isRedFlag ? (
                        <AlertTriangle className="w-3.5 h-3.5 text-[#FF5555] shrink-0 mt-0.5" />
                      ) : (
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#4ADE80] shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="text-xs font-medium text-[#E6F0E8]">{clue.label}</div>
                        <p className="text-[11px] text-[#84958B] mt-0.5 leading-snug">{clue.explanation}</p>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="p-3 bg-[#030404] border border-[#1F2A23] rounded-[3px] text-[11px] text-[#E6F0E8]/90 leading-relaxed">
                  <span className="font-mono text-[10px] text-[#45D6FF] block mb-1 uppercase">Defensive Takeaway</span>
                  {scenario.takeaway}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </ToolShell>
  );
};
