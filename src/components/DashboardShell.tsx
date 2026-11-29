import React, { useEffect, useState } from 'react';
import {
  Bell,
  LogOut,
  Menu,
  Moon,
  Shield,
  Sun,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  where,
} from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { NotificationItem } from '../types/domain';

export interface NavItem {
  id: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  section?: string;
}

interface DashboardShellProps {
  roleLabel: string;
  navItems: NavItem[];
  activeTab: string;
  onSelectTab: (id: string) => void;
  onBackToPublic: () => void;
  adminToggle?: {
    inAdminView: boolean;
    onToggleAdminView: () => void;
  };
  children: React.ReactNode;
}

export function DashboardShell({
  roleLabel,
  navItems,
  activeTab,
  onSelectTab,
  onBackToPublic,
  adminToggle,
  children,
}: DashboardShellProps) {
  const { firebaseUser, account, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  useEffect(() => {
    if (!firebaseUser) return;
    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', firebaseUser.uid),
      orderBy('createdAt', 'desc'),
      limit(15)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setNotifications(snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));
      },
      (err) => {
        // Fallback without orderBy if composite index is still building
        if (err.message.includes('index')) {
          const fallbackQ = query(
            collection(db, 'notifications'),
            where('userId', '==', firebaseUser.uid),
            limit(15)
          );
          onSnapshot(fallbackQ, (s) => {
            setNotifications(s.docs.map((d) => ({ id: d.id, ...(d.data() as any) })));
          }, (e2) => handleFirestoreError(e2, OperationType.LIST, 'notifications'));
        } else {
          handleFirestoreError(err, OperationType.LIST, 'notifications');
        }
      }
    );
    return () => unsub();
  }, [firebaseUser]);

  const unreadCount = notifications.filter((n) => !n.read).length;

  const markRead = async (id: string) => {
    try {
      await updateDoc(doc(db, 'notifications', id), { read: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
    }
  };

  const activeNav = navItems.find((n) => n.id === activeTab);

  return (
    <div className="min-h-screen flex bg-[#F6F8FB] dark:bg-[#070B14] text-slate-900 dark:text-slate-100">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-60 lg:shrink-0 border-r border-slate-200/80 dark:border-slate-800/80 bg-white dark:bg-[#0B1120]">
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200/80 dark:border-slate-800/80">
          <button
            onClick={onBackToPublic}
            className="text-base font-bold tracking-tight text-slate-950 dark:text-white whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2"
          >
            <span className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-500" aria-hidden="true" />
            <span>ClientHunt AI</span>
          </button>
          <span className="text-[11px] font-medium text-slate-400 dark:text-slate-500">
            {roleLabel}
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
          {navItems.map((item, idx) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const showSection =
              Boolean(item.section) && (idx === 0 || navItems[idx - 1].section !== item.section);
            return (
              <React.Fragment key={item.id}>
                {showSection && (
                  <p className="px-2.5 pt-3.5 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                    {item.section}
                  </p>
                )}
                <button
                  onClick={() => onSelectTab(item.id)}
                  className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-all cursor-pointer border ${
                    active
                      ? 'bg-blue-50/90 dark:bg-blue-500/12 text-blue-700 dark:text-blue-300 font-semibold border-blue-200/70 dark:border-blue-500/25 shadow-[0_1px_2px_rgba(37,99,235,0.06)]'
                      : 'border-transparent text-slate-600 dark:text-slate-300 font-medium hover:bg-slate-100/80 dark:hover:bg-slate-800/45 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-blue-600 dark:text-blue-400' : 'text-slate-400 dark:text-slate-500'}`} />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {typeof item.badge === 'number' && item.badge > 0 && (
                    <span
                      className={`font-mono tabular-nums text-[11px] ${
                        active ? 'text-blue-700 dark:text-blue-300' : 'text-slate-400 dark:text-slate-500'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              </React.Fragment>
            );
          })}
        </nav>

        <div className="p-3.5 border-t border-slate-200/80 dark:border-slate-800/80 space-y-2.5">
          {adminToggle && (
            <button
              onClick={adminToggle.onToggleAdminView}
              className="w-full flex items-center justify-center gap-2 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
            >
              <Shield className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              {adminToggle.inAdminView ? 'Exit Admin Console' : 'Admin Console'}
            </button>
          )}
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold truncate text-slate-900 dark:text-white">
                {account?.displayName || firebaseUser?.displayName || 'Account'}
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {firebaseUser?.email}
              </p>
            </div>
            <button
              onClick={signOut}
              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              title="Sign Out"
              aria-label="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 w-72 max-w-[85vw] bg-white dark:bg-[#0B1120] h-full flex flex-col border-r border-slate-200 dark:border-slate-800">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="font-bold text-slate-950 dark:text-white flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-blue-600 dark:bg-blue-500" aria-hidden="true" />
                ClientHunt AI
              </span>
              <button onClick={() => setMobileMenuOpen(false)} className="p-1.5 text-slate-500">
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-0.5">
              {navItems.map((item, idx) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const showSection =
                  Boolean(item.section) && (idx === 0 || navItems[idx - 1].section !== item.section);
                return (
                  <React.Fragment key={item.id}>
                    {showSection && (
                      <p className="px-2.5 pt-3 pb-1 text-[11px] font-medium text-slate-400 dark:text-slate-500">
                        {item.section}
                      </p>
                    )}
                    <button
                      onClick={() => {
                        onSelectTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors border ${
                        active
                          ? 'bg-blue-50/90 dark:bg-blue-500/12 text-blue-700 dark:text-blue-300 font-semibold border-blue-200/70 dark:border-blue-500/25'
                          : 'border-transparent text-slate-600 dark:text-slate-300 font-medium hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  </React.Fragment>
                );
              })}
            </nav>
            <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
              {adminToggle && (
                <button
                  onClick={() => {
                    adminToggle.onToggleAdminView();
                    setMobileMenuOpen(false);
                  }}
                  className="text-xs font-semibold text-blue-600 dark:text-blue-400"
                >
                  {adminToggle.inAdminView ? 'Exit Admin' : 'Admin Console'}
                </button>
              )}
              <button onClick={signOut} className="text-xs font-medium text-rose-600">
                Sign Out
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-4 sm:px-6 border-b border-slate-200/80 dark:border-slate-800/80 bg-white/85 dark:bg-[#0B1120]/85 backdrop-blur-md flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 truncate">
              <span>{roleLabel}</span>
              <span className="mx-2">/</span>
              <span className="font-semibold text-slate-900 dark:text-white">
                {activeNav?.label || 'Overview'}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0 relative">
            <button
              onClick={toggleTheme}
              className="p-2 rounded-lg border border-transparent hover:border-slate-200/80 dark:hover:border-slate-700/80 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              aria-label="Toggle color theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              onClick={() => setNotifOpen((o) => !o)}
              className="relative p-2 rounded-lg border border-transparent hover:border-slate-200/80 dark:hover:border-slate-700/80 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100/80 dark:hover:bg-slate-800/70 transition-colors cursor-pointer"
              aria-label="Open notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1 right-1 min-w-[14px] h-3.5 px-1 rounded-full bg-blue-600 text-white text-[9px] font-mono tabular-nums flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            {notifOpen && (
              <div className="absolute right-0 top-12 w-80 max-w-[90vw] rounded-xl border border-slate-200/90 dark:border-slate-800/90 bg-white dark:bg-[#10182B] shadow-2xl p-3 z-50">
                <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">Notifications</span>
                  <button onClick={() => setNotifOpen(false)} className="text-xs text-slate-400 hover:text-slate-700 cursor-pointer">
                    Close
                  </button>
                </div>
                <div className="mt-2 max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                  {notifications.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                      No notifications yet.
                    </p>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        onClick={() => markRead(n.id)}
                        className={`w-full text-left py-2.5 px-2 rounded-lg transition-colors cursor-pointer ${
                          n.read ? 'opacity-65' : 'bg-blue-50/60 dark:bg-blue-950/30'
                        }`}
                      >
                        <p className="text-xs font-semibold text-slate-900 dark:text-white">{n.title}</p>
                        <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">{n.message}</p>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-6xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
