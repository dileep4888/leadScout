import React, { useState } from 'react';
import { Menu, Moon, Sun, X } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';

export type PublicPageRoute =
  | 'home'
  | 'opportunities'
  | 'businesses'
  | 'projects'
  | 'scholarships'
  | 'terms'
  | 'privacy';

interface PublicHeaderProps {
  currentPage: PublicPageRoute;
  onNavigate: (page: PublicPageRoute) => void;
  onOpenAuth: (mode: 'login' | 'register') => void;
  onEnterDashboard: () => void;
  onOpenAdmin: () => void;
}

export function PublicHeader({
  currentPage,
  onNavigate,
  onOpenAuth,
  onEnterDashboard,
  onOpenAdmin,
}: PublicHeaderProps) {
  const { theme, toggleTheme } = useTheme();
  const { firebaseUser } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems: Array<{ id: PublicPageRoute; label: string }> = [
    { id: 'opportunities', label: 'Jobs' },
    { id: 'businesses', label: 'Businesses' },
    { id: 'projects', label: 'Projects' },
    { id: 'scholarships', label: 'Scholarships' },
  ];

  const scrollToSection = (hash: string) => {
    if (currentPage !== 'home') {
      onNavigate('home');
      setTimeout(() => {
        document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' });
      }, 60);
    } else {
      document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' });
    }
    setMobileOpen(false);
  };

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-[#070B14]/85 backdrop-blur-md">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
        <button
          onClick={() => {
            onNavigate('home');
            setMobileOpen(false);
          }}
          className="text-lg font-bold tracking-tight text-slate-950 dark:text-white whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2"
        >
          <span className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-500" aria-hidden="true" />
          <span>ClientHunt AI</span>
        </button>

        <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600 dark:text-slate-300">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => onNavigate(item.id)}
              className={`whitespace-nowrap shrink-0 transition-colors cursor-pointer py-1 border-b-2 ${
                currentPage === item.id
                  ? 'text-slate-950 dark:text-white border-blue-600 dark:border-blue-400'
                  : 'border-transparent hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          ))}
          <button
            onClick={() => scrollToSection('pricing')}
            className="whitespace-nowrap shrink-0 hover:text-slate-950 dark:hover:text-white transition-colors cursor-pointer py-1 border-b-2 border-transparent"
          >
            Pricing
          </button>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={toggleTheme}
            className="p-2 rounded-lg border border-transparent hover:border-slate-200/80 dark:hover:border-slate-700/80 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {firebaseUser ? (
            <button
              onClick={onEnterDashboard}
              className="hidden sm:inline-flex items-center px-4 py-2 text-sm font-semibold rounded-lg bg-blue-600 hover:bg-blue-700 text-white shadow-sm shadow-blue-600/20 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              Open Workspace
            </button>
          ) : (
            <button
              onClick={() => onOpenAuth('register')}
              className="hidden sm:inline-flex items-center px-4 py-2 text-sm font-semibold rounded-lg bg-slate-950 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-700 text-white shadow-sm shadow-slate-950/15 dark:shadow-blue-600/25 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              Get Started
            </button>
          )}

          <button
            onClick={() => setMobileOpen((o) => !o)}
            className="md:hidden p-2 rounded-lg text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            aria-label="Toggle navigation menu"
          >
            {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>
        </div>
      </div>

      {mobileOpen && (
        <div className="md:hidden border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0B1120] px-4 py-4 space-y-1.5">
          {navItems.map((item) => (
            <button
              key={item.id}
              onClick={() => {
                onNavigate(item.id);
                setMobileOpen(false);
              }}
              className="block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              {item.label}
            </button>
          ))}
          <button
            onClick={() => scrollToSection('pricing')}
            className="block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Pricing
          </button>
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onOpenAdmin();
            }}
            className="block w-full text-left px-3 py-2.5 rounded-lg text-sm font-medium text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Admin Login
          </button>
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            {firebaseUser ? (
              <button
                onClick={() => {
                  setMobileOpen(false);
                  onEnterDashboard();
                }}
                className="w-full px-4 py-2.5 text-sm font-semibold rounded-lg bg-blue-600 text-white"
              >
                Open Workspace
              </button>
            ) : (
              <button
                onClick={() => {
                  setMobileOpen(false);
                  onOpenAuth('register');
                }}
                className="w-full px-4 py-2.5 text-sm font-semibold rounded-lg bg-slate-950 dark:bg-blue-600 text-white"
              >
                Get Started
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
}
