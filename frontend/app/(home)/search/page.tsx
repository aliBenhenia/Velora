'use client';

import React, { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { motion } from 'framer-motion';
import { Loader2 } from 'lucide-react';
import api, { errorMessage } from '@/lib/api';
import { getImageUrl } from '@/lib/utils';
import type { Suggestions } from '@/contexts/discover-context';

const field =
  'w-full min-w-0 h-12 bg-white/10 border border-white/20 text-white placeholder:text-white/50 rounded-xl px-4 focus:outline-none focus:border-purple-400';
const box = 'p-5 bg-white/10 backdrop-blur-lg rounded-2xl border border-white/20';

export default function SearchPage() {
  const [minAge, setMinAge] = useState('');
  const [maxAge, setMaxAge] = useState('');
  const [city, setCity] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [tags, setTags] = useState<string[]>([]);
  const [results, setResults] = useState<Suggestions[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState('');
  const resultsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (results || error) resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [results, error]);

  useEffect(() => {
    api
      .get<{ name: string }[]>('/profile/available-tags')
      .then((res) => setTags(res.data.map((tag) => tag.name).slice(0, 24)))
      .catch(() => undefined);
  }, []);

  const search = async (event: React.FormEvent) => {
    event.preventDefault();
    setSearching(true);
    setError('');
    try {
      const params = { minAge, maxAge, city: city.trim(), tags: picked.join(','), maxDistance: 20100, limit: 50 };
      const filled = Object.fromEntries(Object.entries(params).filter(([, value]) => value !== ''));
      const res = await api.post('/suggestions', {}, { params: filled });
      setResults(res.data.suggestions);
      if (res.data.message) setError('Set your location first, with the pin at the top of the page.');
    } catch (err) {
      setError(errorMessage(err, 'The search did not work. Please try again.'));
    } finally {
      setSearching(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
      className="h-full overflow-y-auto no-scrollbar py-6 space-y-6"
    >
      <div className="text-center">
        <h1 className="text-4xl font-bold text-white mb-2">Advanced Search</h1>
        <p className="text-purple-200">Search everywhere, not only around you</p>
      </div>

      <form onSubmit={search} className="max-w-2xl mx-auto space-y-4">
        <fieldset className={box}>
          <legend className="sr-only">Age</legend>
          <span className="text-white font-semibold mb-3 block">Age Range</span>
          <div className="flex gap-4">
            <input type="number" min={18} max={120} placeholder="Min" aria-label="Minimum age" className={field} value={minAge} onChange={(e) => setMinAge(e.target.value)} />
            <input type="number" min={18} max={120} placeholder="Max" aria-label="Maximum age" className={field} value={maxAge} onChange={(e) => setMaxAge(e.target.value)} />
          </div>
        </fieldset>

        <div className={box}>
          <label htmlFor="city" className="text-white font-semibold mb-3 block">City or country</label>
          <input id="city" type="text" placeholder="Casablanca" className={field} value={city} onChange={(e) => setCity(e.target.value)} />
        </div>

        {tags.length > 0 && (
          <div className={box}>
            <span className="text-white font-semibold mb-3 block">Interests</span>
            <div className="flex flex-wrap gap-2">
              {tags.map((tag) => {
                const active = picked.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPicked((prev) => (active ? prev.filter((t) => t !== tag) : [...prev, tag]))}
                    className={`px-4 py-2 border border-purple-400 rounded-full transition-all ${
                      active ? 'bg-purple-500 text-white' : 'bg-purple-400/20 text-purple-200 hover:bg-purple-400/40'
                    }`}
                  >
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <button
          type="submit"
          disabled={searching}
          className="w-full h-12 bg-linear-to-r from-purple-500 to-pink-500 text-white rounded-xl font-semibold hover:shadow-lg hover:shadow-purple-500/50 transition-all disabled:opacity-60 flex items-center justify-center"
        >
          {searching ? <Loader2 className="w-5 h-5 animate-spin" /> : 'Search'}
        </button>
      </form>

      <div ref={resultsRef} />
      {error && <p role="alert" className="text-red-300 text-center">{error}</p>}

      {results && !error && (
        <section className="max-w-4xl mx-auto" aria-live="polite">
          <p className="text-white/70 text-center mb-4">
            {results.length === 0 ? 'Nobody matches this search.' : `${results.length} found`}
          </p>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
            {results.map((person) => {
              const photo = person.photos.find((p) => p.is_profile_picture) ?? person.photos[0];
              return (
                <Link key={person.id} href={`/profile/${person.username}`} className="group relative aspect-square rounded-2xl overflow-hidden">
                  <Image src={getImageUrl(photo?.photo_url)} alt="" fill className="object-cover group-hover:scale-105 transition-transform" />
                  <span className="absolute inset-x-0 bottom-0 p-3 bg-linear-to-t from-black/80 to-transparent text-white">
                    <span className="block font-semibold truncate">{person.username}, {person.age}</span>
                    <span className="block text-sm text-white/70 truncate">{person.city || `${person.distance} km away`}</span>
                  </span>
                </Link>
              );
            })}
          </div>
        </section>
      )}
    </motion.div>
  );
}
