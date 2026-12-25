import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, ShieldCheck, FileText, HelpCircle, RefreshCw, Info, Mail, Phone, MapPin, User } from 'lucide-react';
import { api } from '../utils/api';
import SiteFooter from '../components/SiteFooter';

function useShopData() {
  const [shop, setShop] = useState(null);
  useEffect(() => {
    api.get('/public/shop').then((r) => setShop(r.data)).catch(() => {});
  }, []);
  return shop;
}

function PageShell({ title, icon: Icon, children }) {
  const shop = useShopData();
  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 flex flex-col">
      <div className="max-w-4xl w-full mx-auto px-4 py-8 flex-1">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-indigo-600 font-semibold hover:underline mb-6">
          <ArrowLeft className="w-4 h-4" /> Back to {shop?.shopName || 'Print Hub'}
        </Link>
        <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-10 space-y-5">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Icon className="w-5 h-5" />
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900">{title}</h1>
          </div>
          <div className="space-y-4 text-sm sm:text-base leading-relaxed text-slate-600">
            {children(shop)}
          </div>
        </div>
      </div>
      <SiteFooter shop={shop} />
    </div>
  );
}

export function AboutPage() {
  return (
    <PageShell title="About Us" icon={Info}>
      {(shop) => (
        <>
          <p>
            Welcome to <strong>{shop?.shopName || 'QR Se Print'}</strong>, a modern QR-based instant document and ID card printing service
            {shop?.proprietorName ? ` managed by ${shop.proprietorName}` : ''}.
          </p>
          <p>
            Our mission is to eliminate long queues, USB cable hassles, and WhatsApp file sharing clutter at print shops. Simply scan our shop QR code, upload your PDF or ID card (Aadhaar, PAN, Voter ID), let our smart AI auto-crop it to exact CR80 card size (85.6mm × 53.98mm) on an A4 sheet, preview it live, and send your print command directly to our counter.
          </p>
          <p>
            <strong>Location:</strong> {shop?.address || 'Main Market'} • <strong>Working Hours:</strong> {shop?.openHours || '09:00 AM - 09:00 PM'}
          </p>
        </>
      )}
    </PageShell>
  );
}

export function PrivacyPolicyPage() {
  return (
    <PageShell title="Privacy Policy" icon={ShieldCheck}>
      {(shop) => (
        <>
          <p>
            At <strong>{shop?.shopName || 'QR Se Print'}</strong>, your document privacy is our top priority. This Privacy Policy explains how we handle uploaded files, personal details, and third-party advertising cookies.
          </p>
          <h2 className="font-bold text-slate-900 text-lg pt-2">1. Document & ID Card Handling</h2>
          <p>
            Files uploaded for printing (PDFs, Aadhaar/ID card images, passport photos) are used strictly to fulfill your print request. All uploaded files are automatically scheduled for permanent deletion after printing ({shop?.features?.autoDeleteHours || 24} hours max).
          </p>
          <h2 className="font-bold text-slate-900 text-lg pt-2">2. Information We Collect</h2>
          <p>
            We only collect the name, optional phone number, and print preferences you provide to generate your Print Token and notify you when your printout is ready.
          </p>
          <h2 className="font-bold text-slate-900 text-lg pt-2">3. Google AdSense & Cookies</h2>
          <p>
            We may use third-party advertising services such as Google AdSense. Google uses cookies (such as the DART cookie) to serve ads based on your prior visits to this website or other websites. You may opt out of personalized advertising by visiting Google Ads Settings.
          </p>
          <h2 className="font-bold text-slate-900 text-lg pt-2">4. Contact</h2>
          <p>
            For any privacy questions, contact {shop?.proprietorName || 'the Proprietor'} at {shop?.email || 'contact@easyuverse.shop'} or {shop?.phone}.
          </p>
        </>
      )}
    </PageShell>
  );
}

export function TermsPage() {
  return (
    <PageShell title="Terms & Conditions" icon={FileText}>
      {(shop) => (
        <>
          <p>By using <strong>{shop?.shopName || 'QR Se Print'}</strong>, you agree to the following terms:</p>
          <ul className="list-disc pl-5 space-y-2">
            <li>You confirm that you own or have legal permission to print the documents and ID cards you upload.</li>
            <li>Prices displayed during checkout (including B&W, Color, Lamination, and Binding) are final and payable at the counter in Cash (until online payment is enabled).</li>
            <li>The shop reserves the right to reject print requests containing prohibited, illegal, or unreadable content.</li>
            <li>Customers must verify the live A4 preview before submitting the print command.</li>
          </ul>
        </>
      )}
    </PageShell>
  );
}

export function RefundPolicyPage() {
  return (
    <PageShell title="Return & Refund Policy" icon={RefreshCw}>
      {(shop) => (
        <>
          <p>
            Since printing is a customized physical service, printouts cannot be returned once printed according to your approved preview.
          </p>
          <ul className="list-disc pl-5 space-y-2">
            <li><strong>Cancellation:</strong> You may request cancellation at the counter before the Admin approves and prints your token.</li>
            <li><strong>Reprint Guarantee:</strong> If there is a printer defect (ink smudge, paper jam, or wrong page printed by the shop), we will gladly reprint your job free of cost.</li>
            <li><strong>Refunds:</strong> For any billing discrepancy, please speak directly with {shop?.proprietorName || 'the shop counter'} on the same day with your Token Number.</li>
          </ul>
        </>
      )}
    </PageShell>
  );
}

export function HelpPage() {
  return (
    <PageShell title="Help & Frequently Asked Questions" icon={HelpCircle}>
      {(shop) => (
        <div className="space-y-4">
          <div>
            <h3 className="font-bold text-slate-900">1. How do I print my Aadhaar or ID Card?</h3>
            <p>Select "Aadhaar / ID Card", upload the front and back photos, check the AI-cropped A4 preview, and tap "Send Print Command". Show your Token Number at the counter.</p>
          </div>
          <div>
            <h3 className="font-bold text-slate-900">2. How do I pay?</h3>
            <p>Currently, Cash at Counter is selected by default. Pay after your printout is approved and printed.</p>
          </div>
          <div>
            <h3 className="font-bold text-slate-900">3. Are my uploaded ID cards safe?</h3>
            <p>Yes! Files are auto-deleted from our storage after printing so your personal documents are never retained unnecessarily.</p>
          </div>
          <div>
            <h3 className="font-bold text-slate-900">4. Need urgent help?</h3>
            <p>Call us at {shop?.phone} or visit {shop?.address}.</p>
          </div>
        </div>
      )}
    </PageShell>
  );
}

export function ContactPage() {
  return (
    <PageShell title="Contact Us" icon={Mail}>
      {(shop) => (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900"><User className="w-4 h-4 text-indigo-600" /> Proprietor</div>
            <p>{shop?.proprietorName || 'Shop Proprietor'}</p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900"><Phone className="w-4 h-4 text-indigo-600" /> Phone / WhatsApp</div>
            <p>{shop?.phone}</p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900"><Mail className="w-4 h-4 text-indigo-600" /> Email</div>
            <p>{shop?.email || 'contact@easyuverse.shop'}</p>
          </div>
          <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center gap-2 font-bold text-slate-900"><MapPin className="w-4 h-4 text-indigo-600" /> Shop Address</div>
            <p>{shop?.address}</p>
          </div>
        </div>
      )}
    </PageShell>
  );
}
