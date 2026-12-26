import React from 'react';
import { Link } from 'react-router-dom';
import { MapPin, Phone, Mail, User, Globe, Share2, Heart, Tag } from 'lucide-react';

export default function SiteFooter({ shop, dark = false }) {
  const devName = shop?.footerCredit?.developerName || 'EasyUVerse Shop';
  const devUrl = shop?.footerCredit?.developerUrl || 'https://easyuverse.shop';
  const showDev = shop?.footerCredit?.showDeveloperCredit !== false;

  return (
    <footer
      className={`mt-16 border-t ${
        dark ? 'bg-slate-900 border-slate-800 text-slate-300' : 'bg-white border-slate-200 text-slate-600'
      }`}
    >
      <div className="max-w-6xl mx-auto px-4 py-10 grid grid-cols-1 md:grid-cols-4 gap-8 text-xs sm:text-sm">
        {/* Shop & Proprietor Info */}
        <div className="space-y-2.5 md:col-span-2">
          <h3 className={`font-extrabold text-base ${dark ? 'text-white' : 'text-slate-900'}`}>
            {shop?.shopName || 'QR Se Print — Smart Print Hub'}
          </h3>
          {shop?.proprietorName && (
            <p className="flex items-center gap-2">
              <User className="w-4 h-4 text-indigo-500 shrink-0" />
              <span>
                Proprietor: <strong className={dark ? 'text-white' : 'text-slate-800'}>{shop.proprietorName}</strong>
              </span>
            </p>
          )}
          {shop?.address && (
            <p className="flex items-center gap-2">
              <MapPin className="w-4 h-4 text-indigo-500 shrink-0" />
              <span>{shop.address}</span>
            </p>
          )}
          <div className="flex flex-wrap gap-4 pt-1">
            {shop?.phone && (
              <a href={`tel:${shop.phone}`} className="flex items-center gap-1.5 hover:text-indigo-500">
                <Phone className="w-3.5 h-3.5" /> {shop.phone}
              </a>
            )}
            {shop?.email && (
              <a href={`mailto:${shop.email}`} className="flex items-center gap-1.5 hover:text-indigo-500">
                <Mail className="w-3.5 h-3.5" /> {shop.email}
              </a>
            )}
          </div>
          {shop?.gstNumber && <p className="text-[11px] text-slate-400">GSTIN: {shop.gstNumber}</p>}

          {/* Social Links */}
          <div className="flex items-center gap-3 pt-2">
            {shop?.socialLinks?.website && (
              <a href={shop.socialLinks.website} target="_blank" rel="noreferrer" className="p-2 rounded-lg bg-slate-100 text-slate-700 hover:bg-indigo-50 hover:text-indigo-600" title="Website">
                <Globe className="w-4 h-4" />
              </a>
            )}
            {shop?.socialLinks?.instagram && (
              <a href={shop.socialLinks.instagram} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-pink-50 hover:text-pink-600 text-xs font-semibold inline-flex items-center gap-1" title="Instagram">
                <Share2 className="w-3.5 h-3.5" /> Instagram
              </a>
            )}
            {shop?.socialLinks?.facebook && (
              <a href={shop.socialLinks.facebook} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-blue-50 hover:text-blue-600 text-xs font-semibold inline-flex items-center gap-1" title="Facebook">
                <Share2 className="w-3.5 h-3.5" /> Facebook
              </a>
            )}
            {shop?.socialLinks?.youtube && (
              <a href={shop.socialLinks.youtube} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-rose-50 hover:text-rose-600 text-xs font-semibold inline-flex items-center gap-1" title="YouTube">
                <Share2 className="w-3.5 h-3.5" /> YouTube
              </a>
            )}
            {shop?.socialLinks?.twitter && (
              <a href={shop.socialLinks.twitter} target="_blank" rel="noreferrer" className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 hover:bg-sky-50 hover:text-sky-600 text-xs font-semibold inline-flex items-center gap-1" title="Twitter / X">
                <Share2 className="w-3.5 h-3.5" /> X
              </a>
            )}
          </div>
        </div>

        {/* Quick Links */}
        <div className="space-y-2">
          <h4 className={`font-bold text-xs uppercase tracking-wider ${dark ? 'text-slate-400' : 'text-slate-400'}`}>
            Quick Links
          </h4>
          <ul className="space-y-1.5">
            <li><Link to="/" className="hover:text-indigo-500">Home / Print Now</Link></li>
            <li><Link to="/track" className="hover:text-indigo-500">Track Print Token</Link></li>
            <li><Link to="/about" className="hover:text-indigo-500">About Us</Link></li>
            <li><Link to="/help" className="hover:text-indigo-500">Help & FAQ</Link></li>
            <li><Link to="/contact" className="hover:text-indigo-500">Contact Us</Link></li>
          </ul>
        </div>

        {/* Legal & AdSense Compliance */}
        <div className="space-y-2">
          <h4 className={`font-bold text-xs uppercase tracking-wider ${dark ? 'text-slate-400' : 'text-slate-400'}`}>
            Policies & Legal
          </h4>
          <ul className="space-y-1.5">
            <li><Link to="/privacy-policy" className="hover:text-indigo-500">Privacy Policy</Link></li>
            <li><Link to="/terms" className="hover:text-indigo-500">Terms & Conditions</Link></li>
            <li><Link to="/refund-policy" className="hover:text-indigo-500">Return & Refund Policy</Link></li>
            <li><Link to="/payment-info" className="hover:text-indigo-500">Payment Methods</Link></li>
          </ul>

          {shop?.features?.allowCoupons !== false && shop?.activeCoupons?.length > 0 && (
            <div className="pt-3 space-y-1.5">
              <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 flex items-center gap-1">
                <Tag className="w-3.5 h-3.5" /> Available Offers
              </div>
              <div className="flex flex-wrap gap-1.5">
                {shop.activeCoupons.map((c) => (
                  <span
                    key={c.code}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-extrabold ${
                      dark
                        ? 'bg-emerald-950/60 border-emerald-700 text-emerald-300'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    }`}
                    title={`Min order ₹${c.minOrderAmount}, Max discount ₹${c.maxDiscount}`}
                  >
                    {c.code} ({c.discountPercent}% OFF)
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Developer Credit Bar */}
      <div className={`border-t py-4 px-4 text-center text-xs ${dark ? 'border-slate-800 text-slate-400' : 'border-slate-100 text-slate-500'}`}>
        <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
          <span>
            © {new Date().getFullYear()} {shop?.shopName || 'QR Se Print'}. All rights reserved.
          </span>
          {showDev && (
            <span className="inline-flex items-center gap-1">
              Developed with <Heart className="w-3.5 h-3.5 text-rose-500 fill-rose-500" /> by{' '}
              <a
                href={devUrl}
                target="_blank"
                rel="noreferrer"
                className="font-bold text-indigo-600 hover:underline"
              >
                {devName} ({devUrl.replace(/^https?:\/\//, '')})
              </a>
            </span>
          )}
        </div>
      </div>
    </footer>
  );
}
