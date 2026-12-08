/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo } from 'react';
import { Search, X, BookOpen, ChevronDown } from 'lucide-react';
import { Navbar } from './components/Navbar.tsx';
import { BatchCard } from './components/BatchCard.tsx';
import { CourseView } from './components/CourseView.tsx';
import { VideoPlayerModal } from './components/VideoPlayerModal.tsx';
import { PdfViewerModal } from './components/PdfViewerModal.tsx';
import { TelegramModal } from './components/TelegramModal.tsx';
import { AboutModal } from './components/AboutModal.tsx';
import type { Batch, ContentItem } from './types.ts';
import localBatchesData from './data/batches.json';

const ITEMS_PER_PAGE = 12;

export default function App() {
  // Batches state (fetched live from server, fallback to local JSON only if offline)
  const [batches, setBatches] = useState<Batch[]>([]);
  const [loadingBatches, setLoadingBatches] = useState<boolean>(true);

  // Tabs: 'new' (all batches) or 'wishlist' (enrolled batches)
  const [currentTab, setCurrentTab] = useState<'new' | 'wishlist'>('new');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [displayedCount, setDisplayedCount] = useState<number>(ITEMS_PER_PAGE);

  // Enrolled list (persisted in localStorage)
  const [enrolledIds, setEnrolledIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('l2rstudy_enrolled') || localStorage.getItem('gbstudy_enrolled') || localStorage.getItem('studybee_wishlist');
      return saved ? JSON.parse(saved).map(String) : [];
    } catch {
      return [];
    }
  });

  // Navigation / Modal states
  const [activeBatch, setActiveBatch] = useState<Batch | null>(null);
  const [activeVideo, setActiveVideo] = useState<{
    item: ContentItem;
    playlist: ContentItem[];
  } | null>(null);
  const [activePdf, setActivePdf] = useState<{ url: string; title: string } | null>(null);
  const [showTelegramModal, setShowTelegramModal] = useState<boolean>(false);
  const [showAboutModal, setShowAboutModal] = useState<boolean>(false);

  // Fetch dynamic batches on mount
  useEffect(() => {
    async function loadBatches() {
      setLoadingBatches(true);
      try {
        const res = await fetch('/api/batches');
        if (res.ok) {
          const data = await res.json();
          const list = [...(data.new || []), ...(data.old || [])];
          if (list.length > 0) {
            setBatches(list);
            return;
          }
        }
        setBatches((localBatchesData.new || []) as Batch[]);
      } catch (err) {
        console.warn('Using local batches data:', err);
        setBatches((localBatchesData.new || []) as Batch[]);
      } finally {
        setLoadingBatches(false);
      }
    }
    loadBatches();
  }, []);

  // Sync URL search params with active batch (support direct links & browser back)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const idParam = params.get('id') || params.get('courseId');
    if (idParam && batches.length > 0) {
      const found = batches.find(
        (b) => String(b.id) === String(idParam) || (b.oldId && String(b.oldId) === String(idParam))
      );
      if (found) setActiveBatch(found);
    }
  }, [batches]);

  // Toggle batch enrollment
  const handleToggleEnroll = (batchId: string | number) => {
    const idStr = String(batchId);
    setEnrolledIds((prev) => {
      const next = prev.includes(idStr)
        ? prev.filter((id) => id !== idStr)
        : [...prev, idStr];
      try {
        localStorage.setItem('l2rstudy_enrolled', JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  // Open batch
  const handleOpenBatch = (batch: Batch) => {
    setActiveBatch(batch);
    const url = new URL(window.location.href);
    url.searchParams.set('id', String(batch.id));
    window.history.pushState({}, '', url.toString());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Back to home
  const handleBackToHome = () => {
    setActiveBatch(null);
    const url = new URL(window.location.href);
    url.searchParams.delete('id');
    url.searchParams.delete('courseId');
    window.history.pushState({}, '', url.toString());
  };

  // Categories list
  const categories = [
    'All',
    'Maths Special',
    'English',
    'Reasoning',
    'GS & GK',
    'Science',
    'Railway & SSC',
    'Mastery & Computer'
  ];

  // Filter batches
  const filteredBatches = useMemo(() => {
    let list = batches;

    if (currentTab === 'wishlist') {
      list = list.filter((b) => enrolledIds.includes(String(b.id)));
    }

    if (selectedCategory !== 'All') {
      const cat = selectedCategory.toLowerCase();
      list = list.filter((b) => {
        const title = b.title.toLowerCase();
        if (cat.includes('math')) return title.includes('math');
        if (cat.includes('english'))
          return (
            title.includes('english') ||
            title.includes('vocab') ||
            title.includes('grammer') ||
            title.includes('comprehension')
          );
        if (cat.includes('reasoning')) return title.includes('reasoning');
        if (cat.includes('gs') || cat.includes('gk')) return title.includes('gs') || title.includes('gk');
        if (cat.includes('science')) return title.includes('science');
        if (cat.includes('railway') || cat.includes('ssc'))
          return (
            title.includes('railway') ||
            title.includes('vande') ||
            title.includes('ssc') ||
            title.includes('cgl') ||
            title.includes('chsl') ||
            title.includes('gd') ||
            title.includes('upsi') ||
            title.includes('police') ||
            title.includes('pet')
          );
        if (cat.includes('mastery') || cat.includes('computer'))
          return (
            title.includes('computer') ||
            title.includes('ai') ||
            title.includes('graphic') ||
            title.includes('editing')
          );
        return true;
      });
    }

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      list = list.filter((b) => b.title.toLowerCase().includes(q) || String(b.id).includes(q));
    }

    return list;
  }, [batches, currentTab, selectedCategory, searchQuery, enrolledIds]);

  const displayedBatches = filteredBatches.slice(0, displayedCount);

  // Video Playlist handlers
  const handlePlayVideo = (videoItem: ContentItem, playlist: ContentItem[]) => {
    setActiveVideo({ item: videoItem, playlist });
  };

  const currentVideoIndex = activeVideo
    ? activeVideo.playlist.findIndex((v) => v.id === activeVideo.item.id)
    : -1;
  const hasNextVideo =
    currentVideoIndex >= 0 && currentVideoIndex < (activeVideo?.playlist.length || 0) - 1;
  const hasPrevVideo = currentVideoIndex > 0;

  const handleNextVideo = () => {
    if (activeVideo && hasNextVideo) {
      setActiveVideo({
        item: activeVideo.playlist[currentVideoIndex + 1],
        playlist: activeVideo.playlist
      });
    }
  };

  const handlePrevVideo = () => {
    if (activeVideo && hasPrevVideo) {
      setActiveVideo({
        item: activeVideo.playlist[currentVideoIndex - 1],
        playlist: activeVideo.playlist
      });
    }
  };

  return (
    <div className="min-h-screen flex flex-col font-sans page-bg text-zinc-100">
      {/* Top Navbar (home view only; CourseView renders its own batch header) */}
      {!activeBatch && (
        <Navbar
          currentTab={currentTab}
          onSelectTab={(tab) => {
            setCurrentTab(tab);
            setDisplayedCount(ITEMS_PER_PAGE);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          enrolledCount={enrolledIds.length}
          totalBatchCount={batches.length}
          onOpenTelegramModal={() => setShowTelegramModal(true)}
          onGoHome={handleBackToHome}
          isInsideCourse={false}
          onOpenAboutModal={() => setShowAboutModal(true)}
        />
      )}

      {/* Main Content Area */}
      <main
        className={
          activeBatch
            ? 'flex-1 w-full relative z-10 pb-16'
            : 'flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6 relative z-10 pb-16'
        }
      >
        {activeBatch ? (
          /* Single Batch / Course Content View */
          <CourseView
            batch={activeBatch}
            onBackToHome={handleBackToHome}
            onPlayVideo={handlePlayVideo}
            onOpenPdf={(url, title) => setActivePdf({ url, title })}
          />
        ) : (
          /* Batches Directory View */
          <div>
            {/* Search Bar */}
            <div className="relative w-full mb-4 group">
              <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-zinc-500 group-focus-within:text-zinc-300 transition-colors">
                <Search className="w-4 h-4" />
              </div>
              <input
                type="text"
                placeholder="Search Vidyagram batches..."
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setDisplayedCount(ITEMS_PER_PAGE);
                }}
                className="w-full bg-[#101218] border border-white/[0.08] text-white text-sm rounded-2xl pl-11 pr-11 py-3.5 placeholder:text-zinc-500 focus:outline-none focus:border-white/25 focus:bg-[#141720] transition-colors"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery('')}
                  className="absolute inset-y-0 right-0 pr-4 flex items-center text-zinc-500 hover:text-white"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Compact Category Filter Strip (only shown when filtering or scrolling categories cleanly) */}
            <div className="flex items-center gap-2 overflow-x-auto hide-scroll pb-1 mb-5">
              {categories.map((cat) => (
                <button
                  key={cat}
                  onClick={() => {
                    setSelectedCategory(cat);
                    setDisplayedCount(ITEMS_PER_PAGE);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    selectedCategory === cat
                      ? 'bg-white text-[#07080c] font-semibold'
                      : 'bg-[#101218] text-zinc-400 border border-white/[0.06] hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            {/* Batches Grid */}
            {loadingBatches ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <div
                    key={n}
                    className="h-80 rounded-[20px] bg-[#0d0f15] border border-white/[0.06] skel"
                  />
                ))}
              </div>
            ) : displayedBatches.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                {displayedBatches.map((batch, index) => (
                  <BatchCard
                    key={batch.id}
                    batch={batch}
                    isEnrolled={enrolledIds.includes(String(batch.id))}
                    onToggleEnroll={handleToggleEnroll}
                    onOpenBatch={handleOpenBatch}
                    index={index}
                  />
                ))}
              </div>
            ) : (
              /* Empty State */
              <div className="flex flex-col items-center justify-center py-20 text-center bg-[#0d0f15] rounded-[20px] border border-white/[0.07] p-6">
                <div className="w-14 h-14 rounded-full bg-white/5 flex items-center justify-center mb-4 text-zinc-500">
                  <BookOpen className="w-7 h-7" />
                </div>
                <h3 className="text-lg font-semibold text-white mb-2">No Batches Found</h3>
                <p className="text-zinc-400 text-xs sm:text-sm max-w-sm mb-4">
                  {currentTab === 'wishlist'
                    ? "You haven't saved any batches yet. Tap Save on any batch card to keep it here."
                    : searchQuery
                    ? `No batch matches "${searchQuery}". Try a different keyword.`
                    : 'No batches in this category.'}
                </p>
                {currentTab === 'wishlist' && (
                  <button
                    onClick={() => setCurrentTab('new')}
                    className="px-5 py-2.5 rounded-xl bg-white text-[#07080c] text-xs font-bold transition-colors hover:bg-zinc-100"
                  >
                    Show All Batches
                  </button>
                )}
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="text-xs text-zinc-300 font-semibold hover:underline"
                  >
                    Clear Search
                  </button>
                )}
              </div>
            )}

            {/* Load More Button */}
            {displayedCount < filteredBatches.length && (
              <div className="w-full flex justify-center mt-8 mb-4">
                <button
                  onClick={() => setDisplayedCount((prev) => prev + ITEMS_PER_PAGE)}
                  className="px-6 py-3 bg-[#101218] border border-white/10 hover:border-white/25 rounded-xl text-white font-semibold text-xs sm:text-sm transition-colors flex items-center gap-2"
                >
                  <span>Load More Batches</span>
                  <ChevronDown className="w-4 h-4 text-zinc-400" />
                </button>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Video Player Modal */}
      {activeVideo && activeBatch && (
        <VideoPlayerModal
          courseId={activeVideo.item.course_id || activeBatch.id}
          videoId={activeVideo.item.id}
          videoTitle={activeVideo.item.Title || activeVideo.item.title}
          onClose={() => setActiveVideo(null)}
          onOpenPdf={(url, title) => setActivePdf({ url, title })}
          onNextVideo={handleNextVideo}
          onPrevVideo={handlePrevVideo}
          hasNext={hasNextVideo}
          hasPrev={hasPrevVideo}
        />
      )}

      {/* PDF Viewer Modal */}
      {activePdf && (
        <PdfViewerModal
          pdfUrl={activePdf.url}
          pdfTitle={activePdf.title}
          onClose={() => setActivePdf(null)}
        />
      )}

      {/* Telegram Channel Popup Modal */}
      <TelegramModal
        isOpen={showTelegramModal}
        onClose={() => setShowTelegramModal(false)}
      />

      {/* About Modal */}
      <AboutModal
        isOpen={showAboutModal}
        onClose={() => setShowAboutModal(false)}
      />

      {/* Minimal Footer */}
      <footer className="border-t border-white/[0.06] bg-[#06070a] py-6 px-4 sm:px-6 text-zinc-500 text-xs">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-4">
          <p>© {new Date().getFullYear()} L2R STUDY</p>
          <div className="flex items-center gap-5">
            <button
              onClick={() => {
                setActiveBatch(null);
                setCurrentTab('new');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="hover:text-zinc-200 transition-colors"
            >
              All Batches
            </button>
            <button
              onClick={() => {
                setActiveBatch(null);
                setCurrentTab('wishlist');
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              className="hover:text-zinc-200 transition-colors"
            >
              Enrolled
            </button>
            <button
              onClick={() => setShowTelegramModal(true)}
              className="hover:text-zinc-200 transition-colors"
            >
              Telegram
            </button>
            <button
              onClick={() => setShowAboutModal(true)}
              className="hover:text-zinc-200 transition-colors"
            >
              About
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
