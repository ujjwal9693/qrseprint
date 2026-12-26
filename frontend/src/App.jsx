import React from 'react';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import CustomerPrintPage from './pages/CustomerPrintPage';
import AdminDashboardPage from './pages/AdminDashboardPage';
import TrackOrderPage from './pages/TrackOrderPage';
import PaymentInfoPage from './pages/PaymentInfoPage';
import DocumentUploader from './components/DocumentUploader';
import {
  AboutPage,
  PrivacyPolicyPage,
  TermsPage,
  RefundPolicyPage,
  HelpPage,
  ContactPage,
} from './pages/LegalPages';

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<CustomerPrintPage />} />
        <Route path="/s/:shopCode" element={<CustomerPrintPage />} />
        <Route path="/track" element={<TrackOrderPage />} />
        <Route path="/track/:tokenNumber" element={<TrackOrderPage />} />
        <Route path="/payment-info" element={<PaymentInfoPage />} />
        <Route
          path="/ai-crop"
          element={
            <div className="min-h-screen bg-slate-50 py-10 px-4">
              <div className="max-w-4xl mx-auto">
                <DocumentUploader />
              </div>
            </div>
          }
        />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/privacy-policy" element={<PrivacyPolicyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/refund-policy" element={<RefundPolicyPage />} />
        <Route path="/help" element={<HelpPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/admin" element={<AdminDashboardPage />} />
      </Routes>
    </BrowserRouter>
  );
}
