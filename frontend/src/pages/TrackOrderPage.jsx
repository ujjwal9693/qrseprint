import React, { useState, useEffect } from 'react';
import { useParams, Link } from 'react-router-dom';
import { Search, ArrowLeft, Printer, Star, MessageSquare } from 'lucide-react';
import { api } from '../utils/api';
import SiteFooter from '../components/SiteFooter';

export default function TrackOrderPage() {
  const { tokenNumber: urlToken } = useParams();
  const [token, setToken] = useState(urlToken || '');
  const [job, setJob] = useState(null);
  const [shop, setShop] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [rating, setRating] = useState(5);
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackSaved, setFeedbackSaved] = useState(false);

  useEffect(() => {
    api.get('/public/shop').then((r) => setShop(r.data)).catch(() => {});
  }, []);

  const fetchToken = async (tok) => {
    if (!tok.trim()) return;
    setLoading(true);
    setError('');
    setFeedbackSaved(false);
    try {
      const { data } = await api.get(`/public/jobs/${tok.trim().toUpperCase()}`);
      setJob(data);
    } catch (err) {
      setJob(null);
      setError(err.response?.data?.error || 'Token not found');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (urlToken) fetchToken(urlToken);
  }, [urlToken]);

  const submitFeedback = async (e) => {
    e.preventDefault();
    if (!job) return;
    const { data } = await api.post(`/public/jobs/${job.tokenNumber}/feedback`, {
      rating,
      feedbackText,
    });
    setJob({ ...job, rating: data.rating, feedbackText: data.feedbackText });
    setFeedbackSaved(true);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      <div className="max-w-lg w-full mx-auto px-4 py-10 flex-1">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900 mb-6 no-print">
          <ArrowLeft className="w-4 h-4" /> Back to Print Page
        </Link>

        <div className="bg-white rounded-3xl shadow-sm border border-slate-200 p-6">
          <h1 className="text-xl font-extrabold text-slate-900 mb-1">Track Print Token</h1>
          <p className="text-xs text-slate-500 mb-4">Enter your token number (e.g. QR-101) to check live queue position & receipt.</p>

          <div className="flex gap-2 no-print">
            <input
              type="text"
              placeholder="QR-101"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm uppercase font-semibold"
            />
            <button
              onClick={() => fetchToken(token)}
              disabled={loading}
              className="px-4 py-2.5 rounded-xl bg-indigo-600 text-white text-sm font-semibold hover:bg-indigo-700 inline-flex items-center gap-1.5"
            >
              <Search className="w-4 h-4" /> Check
            </button>
          </div>

          {error && <p className="text-xs text-rose-600 mt-3">{error}</p>}

          {job && (
            <div className="mt-6 space-y-4">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-extrabold text-xl text-slate-900">{job.tokenNumber}</span>
                  <span className="px-3 py-1 rounded-full text-xs font-bold bg-indigo-100 text-indigo-700 uppercase">
                    {job.status}
                  </span>
                </div>
                {job.status === 'pending' && job.queuePosition > 0 && (
                  <div className="text-xs font-semibold text-amber-700 bg-amber-50 px-3 py-1.5 rounded-lg">
                    Queue Position: #{job.queuePosition} (Est. wait ~{job.queuePosition * 2} mins)
                  </div>
                )}
                {job.adminNote && (
                  <div className="text-xs bg-blue-50 text-blue-800 px-3 py-2 rounded-lg flex items-center gap-2">
                    <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                    <span>Shop Note: {job.adminNote}</span>
                  </div>
                )}
                <div className="text-slate-600">Customer: {job.customerName}</div>
                <div className="text-slate-600">
                  Type: {job.printType.toUpperCase()} ({job.colorMode.toUpperCase()}, {job.copies} copy × {job.pageCount} pg)
                </div>
                {job.bulkDiscountAmount > 0 && (
                  <div className="text-emerald-600 text-xs font-semibold">
                    Bulk Page Discount: -₹{job.bulkDiscountAmount}
                  </div>
                )}
                <div className="font-bold text-slate-900 pt-1 border-t border-slate-200 flex justify-between">
                  <span>Total Payable ({job.paymentMethod.toUpperCase()})</span>
                  <span>₹{job.totalAmount}</span>
                </div>
              </div>

              <button
                onClick={() => window.print()}
                className="w-full py-2.5 rounded-xl border border-slate-300 text-xs font-bold hover:bg-slate-100 inline-flex items-center justify-center gap-1.5 no-print"
              >
                <Printer className="w-4 h-4" /> Print / Save Digital Receipt
              </button>

              {job.status === 'completed' && !job.rating && !feedbackSaved && (
                <form onSubmit={submitFeedback} className="p-4 rounded-2xl border border-slate-200 space-y-3 no-print">
                  <div className="text-xs font-bold text-slate-700">Rate Your Print Experience</div>
                  <div className="flex gap-2">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setRating(s)}
                        className="p-1"
                      >
                        <Star className={`w-6 h-6 ${s <= rating ? 'text-amber-400 fill-amber-400' : 'text-slate-300'}`} />
                      </button>
                    ))}
                  </div>
                  <input
                    type="text"
                    placeholder="Optional feedback..."
                    value={feedbackText}
                    onChange={(e) => setFeedbackText(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                  />
                  <button type="submit" className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold">
                    Submit Rating
                  </button>
                </form>
              )}
              {(job.rating || feedbackSaved) && (
                <div className="text-xs text-emerald-700 bg-emerald-50 p-3 rounded-xl text-center font-semibold">
                  Thank you for your {job.rating || rating}★ rating!
                </div>
              )}
            </div>
          )}
        </div>
      </div>
      <SiteFooter shop={shop} />
    </div>
  );
}
