import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  List,
  MapPin,
  Map as MapIcon,
  Search,
} from 'lucide-react';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  DEMO_BUSINESS_LEADS,
  DEMO_HIRING_OPPORTUNITIES,
  DEMO_SAMPLE_PROJECTS,
  DEMO_SCHOLARSHIPS,
} from '../data/demoData';
import type {
  BusinessLead,
  HiringOpportunity,
  MarketplaceProject,
  ScholarshipRecord,
} from '../types/domain';
import { LeafletMap } from './LeafletMap';
import type { PublicPageRoute } from './PublicHeader';

interface PublicPagesProps {
  page: PublicPageRoute;
  onNavigate: (page: PublicPageRoute) => void;
  onOpenAuth: (mode: 'login' | 'register', role?: 'student' | 'freelancer' | 'business') => void;
  onEnterDashboard: () => void;
  onOpenAdmin?: () => void;
  isSignedIn: boolean;
}

export function PublicPages({
  page,
  onNavigate,
  onOpenAuth,
  onEnterDashboard,
  onOpenAdmin,
  isSignedIn,
}: PublicPagesProps) {
  if (page === 'opportunities') {
    return (
      <PublicOpportunitiesView
        onOpenAuth={onOpenAuth}
        isSignedIn={isSignedIn}
        onEnterDashboard={onEnterDashboard}
      />
    );
  }
  if (page === 'businesses') {
    return (
      <PublicBusinessesView
        onOpenAuth={onOpenAuth}
        isSignedIn={isSignedIn}
        onEnterDashboard={onEnterDashboard}
      />
    );
  }
  if (page === 'projects') {
    return (
      <PublicProjectsView
        onOpenAuth={onOpenAuth}
        isSignedIn={isSignedIn}
        onEnterDashboard={onEnterDashboard}
      />
    );
  }
  if (page === 'scholarships') {
    return (
      <PublicScholarshipsView
        onOpenAuth={onOpenAuth}
        isSignedIn={isSignedIn}
        onEnterDashboard={onEnterDashboard}
      />
    );
  }
  if (page === 'terms' || page === 'privacy') {
    return <LegalPage type={page} onBack={() => onNavigate('home')} />;
  }
  return (
    <HomePage
      onNavigate={onNavigate}
      onOpenAuth={onOpenAuth}
      onEnterDashboard={onEnterDashboard}
      onOpenAdmin={onOpenAdmin}
      isSignedIn={isSignedIn}
    />
  );
}

function HomePage({
  onNavigate,
  onOpenAuth,
  onEnterDashboard,
  onOpenAdmin,
  isSignedIn,
}: {
  onNavigate: (page: PublicPageRoute) => void;
  onOpenAuth: (mode: 'login' | 'register', role?: 'student' | 'freelancer' | 'business') => void;
  onEnterDashboard: () => void;
  onOpenAdmin?: () => void;
  isSignedIn: boolean;
}) {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [imgErrorHero, setImgErrorHero] = useState(false);
  const [imgErrorJaipur, setImgErrorJaipur] = useState(false);

  const faqs = [
    {
      q: 'How does ClientHunt AI separate potential business leads from real hiring posts?',
      a: 'Business Lead Discovery surfaces local businesses from Google Maps and OpenStreetMap and labels service ideas clearly as AI-suggested opportunities without claiming they are hiring. Explicit Hiring Detection scans public job boards and search posts and uses Gemini to verify genuine freelance intent.',
    },
    {
      q: 'Does ClientHunt AI automatically send cold emails or spam DMs?',
      a: 'No. ClientHunt AI generates evidence-backed, editable outreach drafts for Email, Instagram DM, LinkedIn, and WhatsApp. You review, customize, copy, and send messages manually through your preferred channel.',
    },
    {
      q: 'Which regions does ClientHunt AI support?',
      a: 'Discovery presets are tuned first for Jaipur and Rajasthan (C-Scheme, Malviya Nagar, Vaishali Nagar, Mansarovar, Bani Park, Udaipur, Jodhpur) and work seamlessly across India and international markets.',
    },
    {
      q: 'Can businesses also hire freelancers directly on ClientHunt AI?',
      a: 'Yes. Verified business accounts can publish freelance project briefs, review incoming proposals and portfolios, shortlist candidates, and message applicants directly inside the workspace.',
    },
  ];

  return (
    <div className="bg-[#F8FAFC] dark:bg-[#060A13] text-slate-900 dark:text-slate-100">
      {/* Editorial Hero */}
      <div className="ch-hero-ambient border-b border-slate-200/80 dark:border-slate-800/80 bg-white/75 dark:bg-[#060A13]">
        <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-12 pb-12 lg:pt-16 lg:pb-16">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6 py-2">
              <p className="text-xs font-semibold tracking-wide text-blue-600 dark:text-blue-400">
                Client Discovery · Live Jobs · Scholarships
              </p>
              <h1 className="text-[clamp(2.25rem,4.1vw,3.6rem)] font-bold tracking-tight leading-[1.06] text-slate-950 dark:text-white text-balance">
                Find high-fit clients without endless tab switching.
              </h1>
              <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                Discover local businesses that need digital services, detect genuine freelance hiring posts in real time, audit public presence with Gemini, and run outreach in one focused workspace.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register', 'freelancer'))}
                  className="inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isSignedIn ? 'Open Workspace' : 'Start Finding Clients'}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => onNavigate('opportunities')}
                  className="inline-flex items-center gap-2 px-4 py-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0F172A] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/80 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Explore Demo Leads
                </button>
              </div>

              <div className="pt-5 border-t border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500 dark:text-slate-400">
                <span>Google Maps &amp; Places</span>
                <span aria-hidden="true">·</span>
                <span>Google &amp; LinkedIn Jobs</span>
                <span aria-hidden="true">·</span>
                <span>Verified Scholarships</span>
              </div>
            </div>

            <div className="lg:col-span-6 flex">
              <div className="relative w-full rounded-2xl overflow-hidden border border-slate-200/90 dark:border-slate-800/90 bg-slate-100 dark:bg-[#0F172A] min-h-[340px] lg:min-h-[430px] flex-1">
                {!imgErrorHero ? (
                  <img
                    src="/src/assets/images/hero_clienthunt_minimal_1796036272456.jpg"
                    alt="Minimalist map pins connected to structured lead discovery cards"
                    referrerPolicy="no-referrer"
                    onError={() => setImgErrorHero(true)}
                    className="w-full h-full object-cover object-center"
                  />
                ) : (
                  <div className="w-full h-full min-h-[380px] flex flex-col justify-between p-8 bg-[#0B1120] text-white">
                    <span className="text-xs font-mono text-blue-400">ClientHunt AI Workspace</span>
                    <div>
                      <p className="text-xl font-bold">Unified Lead Discovery &amp; Marketplace</p>
                      <p className="text-sm text-slate-400 mt-1">Jaipur, Rajasthan &amp; Worldwide</p>
                    </div>
                  </div>
                )}
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/85 via-slate-950/40 to-transparent pt-10 pb-5 px-5 sm:px-6 text-white">
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <p className="text-xs text-blue-300 font-medium">Jaipur Lead Preview</p>
                      <p className="text-sm sm:text-base font-semibold mt-0.5">
                        Vidyapeeth Apex Coaching · Malviya Nagar
                      </p>
                    </div>
                    <div className="text-right font-mono tabular-nums">
                      <span className="text-[11px] text-slate-300 block">Opportunity Score</span>
                      <span className="text-lg font-bold text-white">91 / 100</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 4-column Platform Capability Strip */}
          <div className="mt-12 pt-8 border-t border-slate-200/80 dark:border-slate-800/80 grid grid-cols-2 lg:grid-cols-4 gap-6 lg:gap-0 lg:divide-x lg:divide-slate-200/80 dark:lg:divide-slate-800/80">
            {[
              { metric: '10 Sources', label: 'Maps, Places, Jobs & Web Search' },
              { metric: '0–100', label: 'Explainable Gemini Lead Scoring' },
              { metric: '4-State', label: 'Verified Scholarship Eligibility' },
              { metric: '9-Stage', label: 'Outreach Pitch & Client CRM' },
            ].map((item, idx) => (
              <div key={item.metric} className={idx > 0 ? 'lg:pl-8' : ''}>
                <p className="text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-950 dark:text-white">
                  {item.metric}
                </p>
                <p className="mt-1 text-xs sm:text-sm text-slate-500 dark:text-slate-400">
                  {item.label}
                </p>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* How It Works */}
      <section className="bg-[#F1F5F9]/80 dark:bg-[#0B1120] py-16 lg:py-20 border-b border-slate-200/70 dark:border-slate-800/70">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="max-w-xl">
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 dark:text-white text-balance">
              Three focused steps from search to signed client.
            </h2>
            <p className="mt-2.5 text-sm sm:text-base text-slate-600 dark:text-slate-300">
              Structured workflows built to keep verified business facts separate from AI suggestions.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-8">
            <div className="border-t border-slate-300/90 dark:border-slate-700/90 pt-5">
              <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">01. Discover</p>
              <h3 className="mt-2 text-base font-semibold text-slate-950 dark:text-white">
                Local Businesses &amp; Live Hiring
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Search Google Maps, Places, OpenStreetMap, Google Jobs, and LinkedIn Jobs by neighborhood, category, or Hinglish prompt.
              </p>
            </div>
            <div className="border-t border-slate-300/90 dark:border-slate-700/90 pt-5">
              <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">02. Score &amp; Verify</p>
              <h3 className="mt-2 text-base font-semibold text-slate-950 dark:text-white">
                Explainable 0–100 Signals
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Audit websites and public presence with Gemini, inspect storefront photos, and isolate genuine freelance intent.
              </p>
            </div>
            <div className="border-t border-slate-300/90 dark:border-slate-700/90 pt-5">
              <p className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400">03. Pitch &amp; Track</p>
              <h3 className="mt-2 text-base font-semibold text-slate-950 dark:text-white">
                Tailored Outreach &amp; CRM
              </h3>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Draft editable pitches for WhatsApp, Email, Instagram, or LinkedIn and track every conversation in your 9-stage CRM.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Core Capabilities — Asymmetric Showcase */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-16 lg:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-7 rounded-2xl border ch-card-surface overflow-hidden flex flex-col justify-between">
            <div className="p-6 sm:p-8">
              <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">Business Lead Discovery</p>
              <h3 className="mt-2 text-xl sm:text-2xl font-bold text-slate-950 dark:text-white text-balance">
                Spot digital gaps across Jaipur &amp; global markets
              </h3>
              <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-xl">
                Filter cafes, coaching institutes, salons, and clinics by website presence, public phone/email, ratings, and verified Google photos without fabricated contacts.
              </p>
            </div>
            <div className="h-60 sm:h-72 w-full bg-slate-100 dark:bg-[#080D1A] overflow-hidden">
              {!imgErrorJaipur ? (
                <img
                  src="/src/assets/images/editorial_cafe_storefront_1796035499763.jpg"
                  alt="Modern specialty coffee roastery and bookstore storefront in Jaipur"
                  referrerPolicy="no-referrer"
                  onError={() => setImgErrorJaipur(true)}
                  className="w-full h-full object-cover object-center"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-sm text-slate-500">
                  Jaipur &amp; Rajasthan Business Discovery
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-5 rounded-2xl border ch-card-surface p-6 sm:p-8 flex flex-col justify-between divide-y divide-slate-200/80 dark:divide-slate-800/80">
            <div className="pb-5">
              <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">01. LeadScout Agent</p>
              <h3 className="mt-1.5 text-lg font-bold text-slate-950 dark:text-white">
                Natural Hinglish search &amp; verified posts
              </h3>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Search inside your workspace using Hinglish or English queries and automatically separate freelance gigs from full-time roles.
              </p>
            </div>

            <div className="py-5">
              <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">02. Evidence-Backed Pitches</p>
              <h3 className="mt-1.5 text-lg font-bold text-slate-950 dark:text-white">
                Editable multi-channel outreach drafts
              </h3>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Generate tailored WhatsApp, Email, Instagram DM, or LinkedIn drafts grounded in verified public business observations.
              </p>
            </div>

            <div className="pt-5">
              <p className="text-xs font-semibold text-violet-600 dark:text-violet-400">03. Direct Marketplace</p>
              <h3 className="mt-1.5 text-lg font-bold text-slate-950 dark:text-white">
                Business-to-Freelancer Hiring
              </h3>
              <p className="mt-2 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                Businesses publish project briefs with real INR or USD budgets, compare proposals, and collaborate directly in workspace chat.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Who It's For */}
      <section className="border-t border-slate-200/80 dark:border-slate-800/80 bg-[#F1F5F9]/80 dark:bg-[#0B1120] py-16 lg:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="rounded-2xl border ch-card-surface p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-3.5">
                <img
                  src="/src/assets/images/avatar_freelancer_pro_1795720231545.jpg"
                  alt="Freelance creative technologist"
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                />
                <div>
                  <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">Freelancers</p>
                  <h3 className="text-base font-bold text-slate-950 dark:text-white">Leads, Jobs &amp; CRM</h3>
                </div>
              </div>
              <ul className="mt-5 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" /> Local Maps leads + LeadScout Agent</li>
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" /> Unified Google &amp; LinkedIn Jobs hub</li>
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" /> 9-stage CRM &amp; AI pitch writer</li>
              </ul>
            </div>
            <button
              onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register', 'freelancer'))}
              className="mt-6 w-full py-2.5 px-4 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Join as Freelancer
            </button>
          </div>

          <div className="rounded-2xl border ch-card-surface p-6 flex flex-col justify-between">
            <div>
              <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">Students</p>
              <h3 className="text-base font-bold text-slate-950 dark:text-white mt-0.5">Scholarships &amp; Grants</h3>
              <ul className="mt-5 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" /> Verified government &amp; global grants</li>
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" /> 4-state AI Eligibility Checker</li>
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" /> Tracker, Compare &amp; Deadline Calendar</li>
              </ul>
            </div>
            <div className="mt-6 flex gap-2">
              <button
                onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register', 'student'))}
                className="flex-1 py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold transition-colors cursor-pointer"
              >
                Join as Student
              </button>
              <button
                onClick={() => onNavigate('scholarships')}
                className="py-2.5 px-3.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Preview
              </button>
            </div>
          </div>

          <div className="rounded-2xl border ch-card-surface p-6 flex flex-col justify-between">
            <div>
              <div className="flex items-center gap-3.5">
                <img
                  src="/src/assets/images/avatar_business_founder_1795720232227.jpg"
                  alt="Business founder"
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-full object-cover border border-slate-200 dark:border-slate-700"
                />
                <div>
                  <p className="text-xs font-semibold text-violet-600 dark:text-violet-400">Businesses</p>
                  <h3 className="text-base font-bold text-slate-950 dark:text-white">Hire Regional Talent</h3>
                </div>
              </div>
              <ul className="mt-5 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" /> Structured briefs in INR or USD</li>
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" /> Compare proposals &amp; portfolios</li>
                <li className="flex items-start gap-2"><Check className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0 mt-0.5" /> Private participant-locked chat</li>
              </ul>
            </div>
            <button
              onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register', 'business'))}
              className="mt-6 w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              Post a Project
            </button>
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 lg:py-20">
        <div className="max-w-xl">
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-950 dark:text-white">
            Transparent plans for real discovery budgets
          </h2>
          <p className="mt-2 text-sm sm:text-base text-slate-600 dark:text-slate-300">
            Built-in quota controls protect your team from runaway scraping credits.
          </p>
        </div>

        <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              name: 'Starter',
              audience: 'Solo freelancers exploring local leads',
              price: '₹0',
              cadence: '/ month',
              limits: [
                'Demo Mode + OpenStreetMap discovery',
                'Up to 25 saved CRM leads',
                'Unlimited project applications',
                'Standard AI pitch drafts',
              ],
              highlight: false,
              cta: 'Start Free',
            },
            {
              name: 'Pro Freelancer',
              audience: 'Active independent specialists',
              price: '₹799',
              cadence: '/ month',
              limits: [
                'Live Maps, Search & Jobs queries',
                'Up to 250 Gemini analyses / month',
                'Unlimited CRM pipeline & history',
                'Multi-channel pitch regeneration',
              ],
              highlight: true,
              cta: 'Choose Pro',
            },
            {
              name: 'Business & Agency',
              audience: 'Hiring teams and studios',
              price: '₹2,499',
              cadence: '/ month',
              limits: [
                'Unlimited marketplace project briefs',
                'Applicant shortlisting & reviews',
                'Hunter.io & Places enrichment',
                'Dedicated quota controls',
              ],
              highlight: false,
              cta: 'Register Business',
            },
          ].map((plan) => (
            <div
              key={plan.name}
              className={`rounded-2xl border p-6 flex flex-col justify-between ch-card-surface ${
                plan.highlight
                  ? 'border-blue-600 dark:border-blue-500 ring-1 ring-blue-500/25'
                  : ''
              }`}
            >
              <div>
                <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{plan.audience}</p>
                <h3 className="mt-1 text-lg font-bold text-slate-950 dark:text-white">{plan.name}</h3>
                <div className="mt-4 flex items-baseline gap-1 font-mono tabular-nums">
                  <span className="text-3xl font-bold text-slate-950 dark:text-white">{plan.price}</span>
                  <span className="text-sm text-slate-500 dark:text-slate-400">{plan.cadence}</span>
                </div>
                <ul className="mt-5 space-y-2.5 text-sm text-slate-600 dark:text-slate-300">
                  {plan.limits.map((lim) => (
                    <li key={lim} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                      <span>{lim}</span>
                    </li>
                  ))}
                </ul>
              </div>
              <button
                onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register'))}
                className={`mt-7 w-full py-2.5 px-4 rounded-lg text-sm font-semibold transition-colors cursor-pointer ${
                  plan.highlight
                    ? 'bg-blue-600 hover:bg-blue-700 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-900 dark:text-white'
                }`}
              >
                {plan.cta}
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* FAQ */}
      <section className="border-t border-slate-200/80 dark:border-slate-800/80 bg-[#F1F5F9]/80 dark:bg-[#0B1120] py-16">
        <div className="max-w-3xl mx-auto px-4 sm:px-6">
          <h2 className="text-2xl font-bold tracking-tight text-slate-950 dark:text-white">
            Frequently Asked Questions
          </h2>
          <div className="mt-6 divide-y divide-slate-200/80 dark:divide-slate-800/80 border-y border-slate-200/80 dark:border-slate-800/80">
            {faqs.map((item, idx) => (
              <div key={item.q} className="py-4">
                <button
                  onClick={() => setOpenFaq(openFaq === idx ? null : idx)}
                  className="w-full flex items-center justify-between gap-4 text-left font-semibold text-sm sm:text-base text-slate-950 dark:text-white cursor-pointer"
                >
                  <span>{item.q}</span>
                  {openFaq === idx ? (
                    <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                  )}
                </button>
                {openFaq === idx && (
                  <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {item.a}
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#060A13] py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-6">
          <div>
            <p className="font-display text-sm font-bold text-slate-950 dark:text-white">ClientHunt AI</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Jaipur, Rajasthan, India &amp; Global · support@clienthunt.ai
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-5 text-xs text-slate-600 dark:text-slate-400">
            <button onClick={() => onNavigate('opportunities')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Jobs &amp; Hiring
            </button>
            <button onClick={() => onNavigate('businesses')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Find Businesses
            </button>
            <button onClick={() => onNavigate('projects')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Projects
            </button>
            <button onClick={() => onNavigate('scholarships')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Scholarships
            </button>
            <button onClick={() => onNavigate('terms')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Terms
            </button>
            <button onClick={() => onNavigate('privacy')} className="hover:text-slate-900 dark:hover:text-white cursor-pointer">
              Privacy
            </button>
            {onOpenAdmin && (
              <button
                type="button"
                onClick={onOpenAdmin}
                className="font-medium text-violet-600 dark:text-violet-400 hover:underline cursor-pointer"
              >
                Admin Login
              </button>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}

function PublicOpportunitiesView({
  onOpenAuth,
  isSignedIn,
  onEnterDashboard,
}: {
  onOpenAuth: (mode: 'login' | 'register') => void;
  isSignedIn: boolean;
  onEnterDashboard: () => void;
}) {
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('All');
  const types = ['All', 'Freelance Project', 'Contract Work', 'Full-Time Job'];

  const filtered = DEMO_HIRING_OPPORTUNITIES.filter((op) => {
    const matchType = typeFilter === 'All' || op.aiClassification === typeFilter;
    const q = search.trim().toLowerCase();
    const matchSearch =
      !q ||
      op.title.toLowerCase().includes(q) ||
      (op.companyName || '').toLowerCase().includes(q) ||
      (op.requiredService || '').toLowerCase().includes(q) ||
      (op.location || '').toLowerCase().includes(q);
    return matchType && matchSearch;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800/80 pb-6">
        <div>
          <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
            Sample Preview · Sign in for Live Discovery
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
            Explicit Hiring Opportunities
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
            Verified source text, AI classification, confidence score, and direct source links.
          </p>
        </div>
        <button
          onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register'))}
          className="px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isSignedIn ? 'Open Dashboard' : 'Sign In for Live Search'}
        </button>
      </div>

      <div className="mt-6 flex flex-col sm:flex-row gap-4 justify-between items-stretch sm:items-center">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by service, title, or location..."
            className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg overflow-x-auto">
          {types.map((t) => (
            <button
              key={t}
              onClick={() => setTypeFilter(t)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                typeFilter === t
                  ? 'bg-white dark:bg-[#060A13] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-5">
        {filtered.map((op: HiringOpportunity) => (
          <article
            key={op.id}
            className="rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#0F172A] p-6 flex flex-col justify-between"
          >
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-blue-600 dark:text-blue-400">{op.aiClassification}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{op.confidenceScore}% match</span>
                <span aria-hidden="true">·</span>
                <span>Sample Demo</span>
              </div>
              <h2 className="mt-2 text-lg font-bold text-slate-950 dark:text-white leading-snug">
                {op.title}
              </h2>
              <p className="mt-1 text-xs text-slate-600 dark:text-slate-300">
                {op.companyName || 'Company not stated'} · {op.location || 'Location not specified'}
                {op.budget ? ` · Budget: ${op.budget}` : ''}
              </p>
              <p className="mt-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {op.originalText}
              </p>
            </div>

            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-4 text-xs">
              <span className="text-slate-500 dark:text-slate-400">
                {op.sourceName} {op.publishedAt ? `· ${op.publishedAt}` : ''}
              </span>
              <button
                onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register'))}
                className="inline-flex items-center gap-1.5 font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
              >
                Generate Pitch <ExternalLink className="w-3.5 h-3.5" />
              </button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

function PublicBusinessesView({
  onOpenAuth,
  isSignedIn,
  onEnterDashboard,
}: {
  onOpenAuth: (mode: 'login' | 'register') => void;
  isSignedIn: boolean;
  onEnterDashboard: () => void;
}) {
  const [queryText, setQueryText] = useState('');
  const [category, setCategory] = useState('All');
  const [onlyWithWebsite, setOnlyWithWebsite] = useState(false);
  const [onlyWithContact, setOnlyWithContact] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'map'>('list');

  const categories = [
    'All',
    'Restaurants and cafes',
    'Coaching institutes',
    'Real estate agencies',
    'Clothing and fashion brands',
    'Gyms and fitness centres',
  ];

  const filtered = DEMO_BUSINESS_LEADS.filter((lead) => {
    const q = queryText.trim().toLowerCase();
    const matchText =
      !q ||
      lead.businessName.toLowerCase().includes(q) ||
      lead.location.toLowerCase().includes(q) ||
      lead.suggestedServices.some((s) => s.toLowerCase().includes(q));
    const matchCat = category === 'All' || lead.category === category;
    const matchWeb = !onlyWithWebsite || lead.hasWebsite;
    const matchContact = !onlyWithContact || Boolean(lead.publicPhone || lead.publicEmail);
    return matchText && matchCat && matchWeb && matchContact;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800/80 pb-6">
        <div>
          <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
            Sample Preview (Jaipur) · Sign in for Live Maps Search
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
            Find Local Businesses
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
            Service recommendations are AI-suggested opportunities based on public listing details.
          </p>
        </div>
        <button
          onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register'))}
          className="px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isSignedIn ? 'Open Discovery Engine' : 'Start Live Search'}
        </button>
      </div>

      <div className="mt-6 grid grid-cols-1 lg:grid-cols-12 gap-3.5 items-center">
        <div className="lg:col-span-5 relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Search business name, area, or service..."
            className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
        <div className="lg:col-span-3">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-white"
          >
            {categories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="lg:col-span-4 flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input type="checkbox" checked={onlyWithWebsite} onChange={(e) => setOnlyWithWebsite(e.target.checked)} className="rounded" />
            Has website
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
            <input type="checkbox" checked={onlyWithContact} onChange={(e) => setOnlyWithContact(e.target.checked)} className="rounded" />
            Has contact
          </label>
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
            <button
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                viewMode === 'list' ? 'bg-white dark:bg-[#060A13] text-slate-900 dark:text-white' : 'text-slate-500'
              }`}
            >
              <List className="w-3.5 h-3.5" /> List
            </button>
            <button
              onClick={() => setViewMode('map')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                viewMode === 'map' ? 'bg-white dark:bg-[#060A13] text-slate-900 dark:text-white' : 'text-slate-500'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" /> Map
            </button>
          </div>
        </div>
      </div>

      <div className="mt-8">
        {viewMode === 'map' ? (
          <LeafletMap leads={filtered} heightClass="h-[480px]" />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {filtered.map((lead: BusinessLead) => (
              <div
                key={lead.id}
                className="rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#0F172A] p-5 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>{lead.category}</span>
                    <span className="font-mono tabular-nums font-semibold text-blue-600 dark:text-blue-400">
                      {lead.opportunityScore}/100
                    </span>
                  </div>
                  <h3 className="mt-2 text-base font-bold text-slate-950 dark:text-white">
                    {lead.businessName}
                  </h3>
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 shrink-0" /> {lead.location}
                  </p>
                  <p className="mt-2.5 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {lead.aiExplanation}
                  </p>
                  <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400">
                    Fit: {lead.suggestedServices.join(' · ')}
                  </p>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                  <span className="text-slate-500 dark:text-slate-400 truncate mr-2">
                    {lead.publicPhone || lead.website || 'Public listing'}
                  </span>
                  <button
                    onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register'))}
                    className="font-semibold text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Analyze
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PublicProjectsView({
  onOpenAuth,
  isSignedIn,
  onEnterDashboard,
}: {
  onOpenAuth: (mode: 'login' | 'register', role?: 'student' | 'freelancer' | 'business') => void;
  isSignedIn: boolean;
  onEnterDashboard: () => void;
}) {
  const [projects, setProjects] = useState<MarketplaceProject[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const snap = await getDocs(
          query(collection(db, 'projects'), where('status', '==', 'Published'), limit(24))
        );
        if (active) {
          setProjects(snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));
        }
      } catch {
        if (active) setProjects([]);
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const displayList = projects.length > 0 ? projects : DEMO_SAMPLE_PROJECTS;
  const showingSample = projects.length === 0;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800/80 pb-6">
        <div>
          <p className="text-xs font-semibold text-blue-600 dark:text-blue-400">
            ClientHunt AI Freelance Marketplace
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
            Browse Freelance Projects
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
            {showingSample
              ? 'Showing a labeled sample preview. Verified businesses publish live briefs from their dashboard.'
              : `Showing ${projects.length} live published projects from verified businesses.`}
          </p>
        </div>
        <button
          onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register', 'business'))}
          className="px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isSignedIn ? 'Open Marketplace' : 'Post a Project'}
        </button>
      </div>

      {loading ? (
        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-5">
          {[1, 2].map((n) => (
            <div key={n} className="h-44 rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-slate-100 dark:bg-[#0F172A] animate-pulse" />
          ))}
        </div>
      ) : (
        <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-5">
          {displayList.map((proj) => (
            <div
              key={proj.id}
              className="rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#0F172A] p-6 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                  <span>{proj.category} · {proj.workMode} · {proj.projectType}</span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                    {proj.currency === 'INR' ? '₹' : '$'}
                    {proj.budgetMin.toLocaleString()} – {proj.budgetMax.toLocaleString()}
                  </span>
                </div>
                <h2 className="mt-2 text-lg font-bold text-slate-950 dark:text-white">{proj.title}</h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {proj.companyName} {proj.location ? `· ${proj.location}` : ''}
                </p>
                <p className="mt-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {proj.description}
                </p>
                <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
                  Skills: {proj.requiredSkills.join(' · ')}
                </p>
              </div>
              <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
                <span className="text-slate-500 dark:text-slate-400">
                  {proj.deadline ? `Deadline: ${proj.deadline}` : 'Flexible timeline'}
                </span>
                <button
                  onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register', 'freelancer'))}
                  className="font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  Submit Proposal
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function PublicScholarshipsView({
  onOpenAuth,
  isSignedIn,
  onEnterDashboard,
}: {
  onOpenAuth: (mode: 'login' | 'register', role?: 'student' | 'freelancer' | 'business') => void;
  isSignedIn: boolean;
  onEnterDashboard: () => void;
}) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All');
  const categories = ['All', 'Government', 'Fellowship & Grant', 'International', 'Private'];

  const filtered = DEMO_SCHOLARSHIPS.filter((s: ScholarshipRecord) => {
    const matchCat = category === 'All' || s.category === category;
    const q = search.trim().toLowerCase();
    const matchQ =
      !q ||
      s.title.toLowerCase().includes(q) ||
      s.provider.toLowerCase().includes(q) ||
      s.country.toLowerCase().includes(q);
    return matchCat && matchQ;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-slate-200/80 dark:border-slate-800/80 pb-6">
        <div>
          <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400">
            Sample Preview · Join as Student for Live Verification &amp; AI Eligibility
          </p>
          <h1 className="mt-1 text-2xl sm:text-3xl font-bold text-slate-950 dark:text-white">
            Scholarship Discovery Hub
          </h1>
          <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300 max-w-2xl">
            Verified source types, official application links, and explicit deadlines.
          </p>
        </div>
        <button
          onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register', 'student'))}
          className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
        >
          {isSignedIn ? 'Open Scholarship Hub' : 'Join as Student'}
        </button>
      </div>

      <div className="mt-6 flex flex-col sm:flex-row gap-4 justify-between items-stretch sm:items-center">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by scholarship name, provider, or country..."
            className="w-full pl-10 pr-4 py-2 rounded-lg border border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#0F172A] text-sm text-slate-900 dark:text-white"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800/80 rounded-lg overflow-x-auto">
          {categories.map((c) => (
            <button
              key={c}
              onClick={() => setCategory(c)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 cursor-pointer ${
                category === c
                  ? 'bg-white dark:bg-[#060A13] text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {c}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-5">
        {filtered.map((s) => (
          <div
            key={s.id}
            className="rounded-xl border border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#0F172A] p-6 flex flex-col justify-between"
          >
            <div>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-semibold text-emerald-600 dark:text-emerald-400">{s.category}</span>
                <span aria-hidden="true">·</span>
                <span>{s.sourceType}</span>
                <span aria-hidden="true">·</span>
                <span>Sample Demo</span>
              </div>
              <h2 className="mt-2 text-lg font-bold text-slate-950 dark:text-white">{s.title}</h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {s.provider} · {s.country} · Amount: {s.amount}
              </p>
              <p className="mt-3 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                {s.description}
              </p>
            </div>
            <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                Deadline: {s.deadline}
              </span>
              <button
                onClick={() => (isSignedIn ? onEnterDashboard() : onOpenAuth('register', 'student'))}
                className="font-semibold text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                Check AI Eligibility
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function LegalPage({ type, onBack }: { type: 'terms' | 'privacy'; onBack: () => void }) {
  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-14">
      <button onClick={onBack} className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline cursor-pointer">
        ← Back to Home
      </button>
      <h1 className="mt-4 text-3xl font-bold text-slate-950 dark:text-white">
        {type === 'terms' ? 'Terms of Service' : 'Privacy & Responsible Discovery Policy'}
      </h1>
      <div className="mt-6 space-y-4 text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
        <p>
          ClientHunt AI aggregates publicly accessible business and hiring information exclusively through authorized APIs and permitted public sources. Automated bypassing of login walls, CAPTCHAs, or private profiles is strictly prohibited.
        </p>
        <p>
          AI-generated opportunity scores and service recommendations are advisory insights derived solely from available public metadata. Freelancers remain responsible for reviewing every outreach draft before sending it manually.
        </p>
        <p>
          Users may export or permanently delete their account and saved workspace records at any time from Dashboard Settings.
        </p>
      </div>
    </div>
  );
}
