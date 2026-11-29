import { useState, useEffect } from "react";
import { useParams, Link } from "react-router-dom";
import {
  Award,
  ShieldCheck,
  Check,
  Copy,
  Printer,
  ExternalLink,
  ArrowLeft,
  Share2,
  Calendar,
  UserCheck,
  Sparkles,
  AlertTriangle,
} from "lucide-react";
import { getCertificateById } from "../services/api";

const CertificateView = () => {
  const { id } = useParams();
  const [certData, setCertData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const fetchCertificate = async () => {
      try {
        setLoading(true);
        setError(null);
        const { data } = await getCertificateById(id);
        setCertData(data.certificate);
      } catch (err) {
        setError(
          err.response?.data?.msg ||
            "Unable to verify certificate. Please check the credential identifier and try again."
        );
      } finally {
        setLoading(false);
      }
    };

    if (id) {
      fetchCertificate();
    }
  }, [id]);

  const handlePrint = () => {
    window.print();
  };

  const currentUrl = typeof window !== "undefined" ? window.location.href : "";

  const handleCopyLink = () => {
    navigator.clipboard.writeText(currentUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  // LinkedIn "Add to Profile" URL Generator
  const getLinkedInAddUrl = () => {
    if (!certData) return "#";
    const issueDate = new Date(certData.issueDate || certData.createdAt);
    const year = issueDate.getFullYear();
    const month = issueDate.getMonth() + 1; // 1-12
    const verifyUrl = `${window.location.origin}/certificates/${certData.certificateId}`;

    const params = new URLSearchParams({
      startTask: "CERTIFICATION_NAME",
      name: certData.skillTitle,
      organizationName: "SkillSwap Platform",
      issueYear: year.toString(),
      issueMonth: month.toString(),
      certUrl: verifyUrl,
      certId: certData.certificateId,
    });

    return `https://www.linkedin.com/profile/add?${params.toString()}`;
  };

  // Twitter/X Share URL
  const getTwitterShareUrl = () => {
    if (!certData) return "#";
    const text = `I just earned my verified Certificate in "${certData.skillTitle}" on SkillSwap through peer mentorship! Check out my verified credential:`;
    return `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}&url=${encodeURIComponent(currentUrl)}`;
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
        <div className="w-12 h-12 border-4 border-indigo-600 border-t-transparent rounded-full animate-spin mb-4"></div>
        <p className="text-sm font-semibold text-slate-600">
          Querying SkillSwap Cryptographic Verification Ledger...
        </p>
      </div>
    );
  }

  if (error || !certData) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white p-8 rounded-3xl border border-slate-200 shadow-sm text-center">
          <div className="w-14 h-14 bg-rose-50 text-rose-600 rounded-2xl flex items-center justify-center mx-auto mb-4 border border-rose-100">
            <AlertTriangle className="w-7 h-7" />
          </div>
          <h2 className="text-xl font-black text-slate-900 mb-2">Verification Failed</h2>
          <p className="text-xs text-slate-600 leading-relaxed mb-6">
            {error || "The credential ID you entered does not match any verified certificates."}
          </p>
          <div className="flex flex-col gap-2">
            <Link
              to="/explore"
              className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 transition"
            >
              Explore Skill Marketplace
            </Link>
            <Link
              to="/"
              className="px-5 py-2.5 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
            >
              Return Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const issueDateFormatted = new Date(certData.issueDate || certData.createdAt).toLocaleDateString(
    undefined,
    {
      year: "numeric",
      month: "long",
      day: "numeric",
    }
  );

  return (
    <div className="min-h-screen bg-slate-900/5 py-8 sm:py-12 px-4 sm:px-6 lg:px-8">
      {/* Top Action Bar (Hidden when printing) */}
      <div className="max-w-4xl mx-auto mb-6 print:hidden">
        <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4">
          <Link
            to="/dashboard"
            className="flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-indigo-600 transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Dashboard</span>
          </Link>

          {/* Verification Badge */}
          <div className="flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-bold">
            <ShieldCheck className="w-4 h-4 text-emerald-600" />
            <span>Verified Authenticated Credential</span>
          </div>

          {/* Sharing & Action Buttons */}
          <div className="flex items-center gap-2 flex-wrap justify-center">
            {/* 1-Click LinkedIn Add to Profile */}
            <a
              href={getLinkedInAddUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-white bg-[#0A66C2] hover:bg-[#004182] shadow-sm transition"
              title="Add this certificate to your LinkedIn profile"
            >
              <svg className="w-4 h-4 fill-white" viewBox="0 0 24 24">
                <path d="M19 3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h14m-.5 15.5v-5.3a3.26 3.26 0 0 0-3.26-3.26c-.85 0-1.84.52-2.28 1.3v-1.11h-2.79v8.37h2.79v-4.93c0-.77.62-1.4 1.39-1.4a1.4 1.4 0 0 1 1.4 1.4v4.93h2.75M6.88 8.56a1.68 1.68 0 0 0 1.68-1.68c0-.93-.75-1.69-1.68-1.69a1.69 1.69 0 0 0-1.69 1.69c0 .93.76 1.68 1.69 1.68m1.39 9.94v-8.37H5.5v8.37h2.77z" />
              </svg>
              <span>Add to LinkedIn</span>
            </a>

            {/* Print / Save as PDF */}
            <button
              onClick={handlePrint}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
              title="Print certificate or save as PDF"
            >
              <Printer className="w-4 h-4 text-slate-600" />
              <span>Print / PDF</span>
            </button>

            {/* Twitter / X Share */}
            <a
              href={getTwitterShareUrl()}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
              title="Share on X / Twitter"
            >
              <Share2 className="w-4 h-4 text-slate-600" />
              <span>Share</span>
            </a>

            {/* Copy Link */}
            <button
              onClick={handleCopyLink}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition"
              title="Copy public verification link"
            >
              {copied ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600" />
                  <span className="text-emerald-700">Copied!</span>
                </>
              ) : (
                <>
                  <Copy className="w-4 h-4 text-slate-600" />
                  <span>Copy Link</span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* ================= OFFICIAL CERTIFICATE CANVAS ================= */}
      <div className="max-w-4xl mx-auto print:max-w-none print:w-full print:m-0">
        <div
          id="certificate-print-area"
          className="relative bg-white rounded-3xl sm:rounded-[36px] shadow-2xl border-8 border-slate-900/10 p-4 sm:p-8 overflow-hidden print:border-4 print:shadow-none print:rounded-none"
        >
          {/* Ornate Gold Outer Border */}
          <div className="relative border-4 border-amber-600/50 rounded-2xl sm:rounded-[28px] p-2 bg-gradient-to-b from-amber-50/20 via-white to-amber-50/20">
            {/* Ornate Inner Dashed Frame */}
            <div className="relative border-2 border-dashed border-amber-600/40 rounded-xl sm:rounded-[20px] px-6 py-10 sm:px-14 sm:py-16 text-center overflow-hidden">
              {/* Background Watermark SVG Guilloche */}
              <div
                className="absolute inset-0 flex items-center justify-center opacity-[0.035] pointer-events-none select-none"
                aria-hidden="true"
              >
                <Award className="w-96 h-96 text-slate-900" />
              </div>

              {/* Corner Ornaments */}
              <div className="absolute top-4 left-4 text-amber-600/60 font-serif text-lg select-none">
                ✦
              </div>
              <div className="absolute top-4 right-4 text-amber-600/60 font-serif text-lg select-none">
                ✦
              </div>
              <div className="absolute bottom-4 left-4 text-amber-600/60 font-serif text-lg select-none">
                ✦
              </div>
              <div className="absolute bottom-4 right-4 text-amber-600/60 font-serif text-lg select-none">
                ✦
              </div>

              {/* Header: SkillSwap Brand & Seal */}
              <div className="mb-6">
                <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-slate-900 text-white text-[11px] font-black tracking-widest uppercase mb-3 shadow-sm">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span>SkillSwap Verified Credential</span>
                </div>
                <h3 className="text-xs sm:text-sm font-black tracking-[0.25em] text-slate-500 uppercase">
                  Global Peer-to-Peer Knowledge Exchange Network
                </h3>
                <h1 className="text-2xl sm:text-4xl font-extrabold text-slate-950 font-serif tracking-tight mt-2">
                  Certificate of Skill Mastery
                </h1>
                <div className="w-24 h-1 bg-gradient-to-r from-amber-400 via-amber-600 to-amber-400 mx-auto mt-3 rounded-full"></div>
              </div>

              {/* Recipient Section */}
              <div className="my-8">
                <p className="text-xs sm:text-sm text-slate-500 uppercase tracking-widest font-semibold mb-2">
                  This is proudly presented to
                </p>
                <div className="flex items-center justify-center gap-3 mb-2">
                  <h2 className="text-3xl sm:text-5xl font-black text-slate-900 font-serif tracking-tight underline decoration-amber-500/30 underline-offset-8">
                    {certData.recipient?.name || "Distinguished Scholar"}
                  </h2>
                </div>
                {certData.recipient?.headline && (
                  <p className="text-xs text-slate-500 font-medium max-w-lg mx-auto mt-2 italic">
                    {certData.recipient.headline}
                  </p>
                )}
              </div>

              {/* Accomplishment Narrative */}
              <div className="max-w-2xl mx-auto space-y-3 mb-10">
                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  for successfully completing rigorous peer-to-peer barter training and demonstrating
                  applied competency in
                </p>

                <div className="inline-block bg-indigo-50/80 border-2 border-indigo-200/90 rounded-2xl px-6 py-3 shadow-inner my-2">
                  <h3 className="text-lg sm:text-2xl font-black text-indigo-900">
                    {certData.skillTitle}
                  </h3>
                  <div className="flex items-center justify-center gap-2 mt-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-indigo-200/70 text-indigo-800">
                      {certData.category || "Skill Barter Exchange"}
                    </span>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                      {certData.exchangeType === "credit_exchange" ? "Credit Exchange" : "Direct Barter"}
                    </span>
                  </div>
                </div>

                <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                  under the direct mentorship, collaborative code review, and live evaluation of peer
                  expert:
                </p>

                {/* Mentor Endorsement Card */}
                <div className="inline-flex items-center gap-3 bg-white px-5 py-2.5 rounded-2xl border border-slate-200 shadow-sm mt-1">
                  <img
                    src={
                      certData.mentor?.avatar ||
                      `https://api.dicebear.com/7.x/initials/svg?seed=${certData.mentor?.name || "Mentor"}`
                    }
                    alt={certData.mentor?.name}
                    className="w-10 h-10 rounded-xl object-cover border border-slate-200"
                  />
                  <div className="text-left">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-slate-900">
                        {certData.mentor?.name || "Verified Mentor"}
                      </span>
                      <UserCheck className="w-3.5 h-3.5 text-indigo-600" />
                    </div>
                    <p className="text-[10px] text-slate-500 font-medium">
                      {certData.mentor?.headline || "Verified Peer Instructor"}
                    </p>
                  </div>
                </div>
              </div>

              {/* Signatures & Seal Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 items-end gap-8 pt-8 border-t border-slate-200/80 my-8">
                {/* Mentor Signature */}
                <div className="text-center sm:text-left">
                  <div className="font-serif italic text-lg sm:text-xl text-slate-800 font-semibold mb-1">
                    {certData.mentor?.name || "Peer Mentor"}
                  </div>
                  <div className="w-40 h-0.5 bg-slate-400 mx-auto sm:mx-0 mb-1"></div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-700">
                    Peer Mentor & Evaluator
                  </p>
                  <p className="text-[9px] text-slate-400">SkillSwap Instructor</p>
                </div>

                {/* Center: Official Gold Ribbon Seal */}
                <div className="flex flex-col items-center justify-center">
                  <div className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-full bg-gradient-to-tr from-amber-600 via-amber-400 to-amber-200 p-1 shadow-lg flex items-center justify-center">
                    <div className="w-full h-full rounded-full border-2 border-dashed border-white/80 bg-gradient-to-br from-amber-600 to-amber-800 flex flex-col items-center justify-center text-white text-center p-1">
                      <ShieldCheck className="w-6 h-6 sm:w-8 sm:h-8 text-amber-200 mb-0.5" />
                      <span className="text-[7px] font-black tracking-widest uppercase text-amber-100">
                        OFFICIAL SEAL
                      </span>
                      <span className="text-[6px] tracking-tight text-white/90 font-bold">
                        VERIFIED
                      </span>
                    </div>
                  </div>
                  <span className="text-[9px] font-black uppercase tracking-widest text-amber-800 mt-2">
                    Ledger Authenticated
                  </span>
                </div>

                {/* Authority Signature */}
                <div className="text-center sm:text-right">
                  <div className="font-serif italic text-lg sm:text-xl text-slate-800 font-semibold mb-1">
                    SkillSwap Council
                  </div>
                  <div className="w-40 h-0.5 bg-slate-400 mx-auto sm:ml-auto sm:mr-0 mb-1"></div>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-slate-700">
                    Verification Authority
                  </p>
                  <p className="text-[9px] text-slate-400">SkillSwap Decentralized Governance</p>
                </div>
              </div>

              {/* Cryptographic Verification Strip */}
              <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-4 text-left flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-[10px] text-slate-500">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1.5 font-mono font-bold text-slate-800 text-xs">
                    <Award className="w-3.5 h-3.5 text-amber-600" />
                    <span>ID: {certData.certificateId}</span>
                  </div>
                  {certData.signatureHash && (
                    <div className="font-mono text-[9px] text-slate-400 break-all line-clamp-1">
                      Digest: {certData.signatureHash}
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-4 text-right">
                  <div>
                    <span className="text-slate-400">Date Issued: </span>
                    <span className="font-semibold text-slate-800">{issueDateFormatted}</span>
                  </div>
                  <div className="hidden sm:block border-l border-slate-200 h-6"></div>
                  <div className="flex items-center gap-1 text-emerald-700 font-bold">
                    <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span>
                    <span>Status: Active & Valid</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Print Stylesheet */}
      <style>{`
        @media print {
          body {
            background: white !important;
            padding: 0 !important;
            margin: 0 !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          header, nav, footer, .print\\:hidden {
            display: none !important;
          }
          #certificate-print-area {
            box-shadow: none !important;
            border: none !important;
            border-radius: 0 !important;
            width: 100% !important;
            max-width: 100% !important;
            padding: 0 !important;
            margin: 0 !important;
          }
        }
      `}</style>
    </div>
  );
};

export default CertificateView;
