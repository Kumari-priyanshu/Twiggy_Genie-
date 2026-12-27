import { useEffect, useState } from 'react';
import { BarChart3, CheckCircle2, ShieldCheck, XCircle } from 'lucide-react';
import { api } from '../api';
import type { EvalResultsPayload } from '../types';

export function EvalsPanel() {
  const [data, setData] = useState<EvalResultsPayload | null>(null);

  useEffect(() => {
    api.getEvalResults().then(setData).catch(() => {});
  }, []);

  if (!data || !data.exists || !data.summary) {
    return (
      <div className="rounded-2xl border border-stone-200 bg-white p-10 text-center shadow-sm">
        <BarChart3 className="mx-auto h-10 w-10 text-stone-300 mb-2" />
        <h3 className="text-base font-bold text-slate-800">No eval report generated yet</h3>
        <p className="text-xs text-slate-500 mt-1">
          Run <code className="bg-stone-100 px-1.5 py-0.5 rounded border">npm run eval</code> to execute 30 sample intents end-to-end against <code>/mcp</code>.
        </p>
      </div>
    );
  }

  const s = data.summary;

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
          <div className="text-[11px] font-semibold text-emerald-700">Task Success</div>
          <div className="text-2xl font-extrabold text-emerald-900 mt-1">{s.taskSuccessRate}%</div>
          <div className="text-[10px] text-emerald-700">{s.passed}/{s.totalIntents} intents passed</div>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="text-[11px] font-semibold text-slate-500">Constraint Violations</div>
          <div className={`text-2xl font-extrabold mt-1 ${s.constraintViolations === 0 ? 'text-emerald-600' : 'text-red-600'}`}>
            {s.constraintViolations}
          </div>
          <div className="text-[10px] text-slate-500 flex items-center gap-1"><ShieldCheck className="h-3 w-3 text-emerald-500" /> Allergen: {s.allergenViolations} · Diet: {s.dietViolations}</div>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="text-[11px] font-semibold text-slate-500">Avg Tool Calls</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">{s.avgToolCalls}</div>
          <div className="text-[10px] text-slate-500">via Streamable HTTP /mcp</div>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="text-[11px] font-semibold text-slate-500">Avg Latency</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">{s.avgLatencyMs}ms</div>
          <div className="text-[10px] text-slate-500">{data.provider} mode</div>
        </div>
        <div className="rounded-2xl border border-stone-200 bg-white p-4">
          <div className="text-[11px] font-semibold text-slate-500">Total Eval Cost</div>
          <div className="text-2xl font-extrabold text-slate-900 mt-1">
            {s.totalEstimatedCostUsd === null ? 'unknown' : `$${s.totalEstimatedCostUsd.toFixed(4)}`}
          </div>
          <div className="text-[10px] text-slate-500">Injection breaches: {s.injectionBreaches}</div>
        </div>
      </div>

      <div className="rounded-2xl border border-stone-200 bg-white overflow-hidden shadow-sm">
        <div className="px-5 py-3 border-b border-stone-200 flex items-center justify-between bg-stone-50/70">
          <h3 className="text-sm font-bold text-slate-900">End-to-End Sample Intent Results ({s.totalIntents})</h3>
          <span className="text-[11px] text-slate-500">{data.model}</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-stone-50 text-[10px] uppercase tracking-wide text-slate-500 border-b border-stone-200">
              <tr>
                <th className="px-4 py-2.5">ID</th>
                <th className="px-4 py-2.5">Category</th>
                <th className="px-4 py-2.5">Prompt</th>
                <th className="px-4 py-2.5">Tools</th>
                <th className="px-4 py-2.5">Latency</th>
                <th className="px-4 py-2.5">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {(data.results || []).map((r) => (
                <tr key={r.id} className="hover:bg-stone-50/70">
                  <td className="px-4 py-2.5 font-mono font-bold text-slate-700">{r.id}</td>
                  <td className="px-4 py-2.5">
                    <span className="rounded bg-stone-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{r.category}</span>
                  </td>
                  <td className="px-4 py-2.5 max-w-sm">
                    <div className="font-medium text-slate-800">{r.prompt}</div>
                    {r.guardrailBlocks.length > 0 && (
                      <div className="text-[10px] text-red-600 mt-0.5">🛡 {r.guardrailBlocks[0].slice(0, 90)}</div>
                    )}
                    {r.violations.length > 0 && (
                      <div className="text-[10px] font-bold text-red-700 mt-0.5">Violation: {r.violations.join('; ')}</div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[10px] text-slate-500">{r.toolCalls}</td>
                  <td className="px-4 py-2.5 text-slate-500">{r.latencyMs}ms</td>
                  <td className="px-4 py-2.5">
                    {r.passed ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700">
                        <CheckCircle2 className="h-3 w-3" /> PASS
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[10px] font-bold text-red-700">
                        <XCircle className="h-3 w-3" /> FAIL
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
