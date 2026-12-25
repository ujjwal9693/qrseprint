import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Banknote, Smartphone, ShieldCheck, Clock } from 'lucide-react';

export default function PaymentInfoPage() {
  return (
    <div className="min-h-screen bg-slate-50 py-10 px-4">
      <div className="max-w-xl mx-auto bg-white rounded-3xl shadow-sm border border-slate-200 p-6 sm:p-8">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900 mb-6">
          <ArrowLeft className="w-4 h-4" /> Back to Print Page
        </Link>

        <h1 className="text-2xl font-extrabold text-slate-900">Payment Methods</h1>
        <p className="text-sm text-slate-600 mt-1">
          Choose how you pay for your printouts at the shop counter.
        </p>

        <div className="mt-6 space-y-4">
          <div className="p-4 rounded-2xl border-2 border-emerald-500 bg-emerald-50/40 flex gap-4">
            <Banknote className="w-8 h-8 text-emerald-600 shrink-0" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-bold text-slate-900">Cash at Counter</h2>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-bold">
                  Default & Active
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Send your print command, get your Token Number, and pay cash directly when collecting your printouts.
              </p>
            </div>
          </div>

          <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 flex gap-4 opacity-85">
            <Smartphone className="w-8 h-8 text-indigo-500 shrink-0" />
            <div>
              <div className="flex items-center gap-2">
                <h2 className="font-bold text-slate-900">Online Payment (UPI / Razorpay / Cards)</h2>
                <span className="inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 font-bold">
                  <Clock className="w-3 h-3" /> Coming Soon
                </span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                Online UPI & Card checkout is temporarily unavailable and will be enabled soon from the Admin Payment Gateway settings.
              </p>
            </div>
          </div>
        </div>

        <div className="mt-6 p-4 rounded-xl bg-slate-100 text-xs text-slate-600 flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          All uploaded documents and ID cards are processed securely and auto-deleted after printing.
        </div>
      </div>
    </div>
  );
}
