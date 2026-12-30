import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import BrandStory from '../components/BrandStory';

export default function LegalOwnership() {
  return (
    <div className="min-h-[80vh] bg-[var(--rh-bg-primary)] pt-24 sm:pt-28">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pb-4">
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.16em] text-[#8F6C2B] dark:text-[#dfc471] hover:underline"
        >
          <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Back to Home</span>
        </Link>
      </div>
      <BrandStory />
    </div>
  );
}
