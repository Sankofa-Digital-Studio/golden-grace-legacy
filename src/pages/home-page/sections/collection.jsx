import React, { useState } from 'react';
import SectionHeading from '../../../components/ui/section-heading';
import OptimizedImage from '../../../components/ui/optimized-image';
import { ShoppingBag, Star, Hexagon, ArrowRight, Sparkles, Bell, MessageCircle } from 'lucide-react';
import { WHATSAPP_NUMBER } from '../../../config/maintenance';
import { buildServiceEnquiryUrl, isServiceEnquiry } from '../../../utils/retail-checkout';
import WaitlistModal from '../../../components/ui/waitlist-modal';
import { CATEGORIES } from '../../../data/constants';
import { SHOP_PRODUCTS as PRODUCTS, matchesCategory, resolveProductOption } from '../../../data/shop-products';

const Collection = ({ onAddToCart }) => {
  const [activeCategory, setActiveCategory] = useState('all');
  const [selectedSizes, setSelectedSizes] = useState({});
  const [waitlistProduct, setWaitlistProduct] = useState(null);

  const filteredProducts =
    activeCategory === 'all' ? PRODUCTS : PRODUCTS.filter((p) => matchesCategory(p, activeCategory));

  const handleSizeSelect = (productId, size) => {
    setSelectedSizes((prev) => ({ ...prev, [productId]: size }));
  };

  const renderServiceCard = (service) => (
    <article
      key={service.id}
      data-product-id={service.id}
      className="flex h-full flex-col rounded-[2rem] border border-white/10 bg-white/[0.02] p-5 md:p-6"
    >
      <div className="relative mb-5 aspect-[4/3] overflow-hidden rounded-[1.5rem] bg-[#0a0a0a]">
        <OptimizedImage
          src={service.img}
          fit="contain"
          alt=""
          className="h-full w-full object-contain p-4"
        />
      </div>
      <p className="mb-2 text-xs font-bold uppercase tracking-widest text-amber-400">
        Bee Services
      </p>
      <h4 className="mb-2 font-serif text-xl text-white">{service.title}</h4>
      {service.tasteNotes && <p className="mb-3 text-sm text-gray-300">{service.tasteNotes}</p>}
      <p className="mb-4 text-sm text-gray-300">
        Guide price R{service.price}. Confirm availability and the fee before booking.
      </p>
      <a
        aria-label={`Enquire about ${service.title} on WhatsApp`}
        href={buildServiceEnquiryUrl({ number: WHATSAPP_NUMBER, service })}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-auto flex min-h-11 items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-3 text-center text-sm font-bold text-black hover:bg-white"
      >
        <MessageCircle aria-hidden="true" size={16} />
        Enquire about this service
      </a>
    </article>
  );

  const renderStandardCard = (product) => {
    if (isServiceEnquiry(product)) return renderServiceCard(product);
    const activeSize = selectedSizes[product.id] || product.sizes[0];
    const selected = resolveProductOption(product, activeSize);

    return (
      <div
        key={product.id}
        data-product-id={product.id}
        className="group relative bg-white/[0.02] border border-white/5 rounded-[2rem] p-5 md:p-6 hover:border-amber-500/30 transition-all duration-700 flex flex-col h-full hover:shadow-2xl hover:shadow-amber-500/5"
      >
        {/* Product Image Stage */}
        <div className="relative aspect-[4/3] sm:aspect-square rounded-[1.5rem] overflow-hidden bg-[#0a0a0a] border border-white/5 mb-5 flex items-center justify-center">
          {product.tag && (
            <span className="absolute top-3 left-3 z-20 bg-amber-500 text-black text-[8px] font-black uppercase tracking-widest px-2.5 py-1 rounded-full shadow-lg">
              {product.tag}
            </span>
          )}
          <OptimizedImage
            src={product.img}
            fit="contain"
            alt={product.title}
            className="w-full h-full object-contain p-4 group-hover:scale-105 transition-transform duration-700"
          />
        </div>

        {/* Identity */}
        <div className="space-y-2 mb-4 flex-1">
          {product.remainingJars && product.totalBatchJars ? (
            <div className="space-y-1 bg-amber-500/[0.06] border border-amber-500/20 p-2 rounded-xl">
              <div className="flex items-center justify-between text-[8px] font-mono uppercase tracking-wider text-amber-400">
                <span className="flex items-center gap-1 font-bold">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                  Only {product.remainingJars} Jars Left
                </span>
                <span className="text-gray-400">{product.batchNumber || product.batch}</span>
              </div>
              <div className="w-full h-1 bg-white/10 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-amber-500 to-amber-300 rounded-full"
                  style={{ width: `${Math.round((1 - product.remainingJars / product.totalBatchJars) * 100)}%` }}
                />
              </div>
            </div>
          ) : product.scarcity ? (
            <div className="flex items-center gap-1.5 text-[8px] font-mono uppercase tracking-wider text-amber-400/90 bg-amber-500/10 border border-amber-500/20 px-2 py-0.5 rounded-full w-fit">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
              {product.scarcity}
            </div>
          ) : null}

          <div className="flex justify-between items-start gap-2">
            <div>
              <p className="text-amber-500 text-[8px] font-black uppercase tracking-[0.25em] mb-0.5">
                {product.flora}
              </p>
              <h4 className="text-white font-serif text-lg sm:text-xl group-hover:text-amber-400 transition-colors leading-snug">
                {product.title}
              </h4>
            </div>
            <p className="text-white font-serif text-lg font-medium whitespace-nowrap">
              <span aria-live="polite">R{selected.price}</span>
            </p>
          </div>

          {product.tasteNotes && (
            <p className="text-gray-400 text-[11px] italic leading-snug line-clamp-2">
              "{product.tasteNotes}"
            </p>
          )}

          <p className="text-gray-500 text-[8px] uppercase font-mono tracking-wider flex items-center gap-1.5 pt-1 border-t border-white/5">
            <Hexagon size={9} className="text-amber-500/40" /> {selected.batch || 'Reserve'} • {selected.vessel}
          </p>
        </div>

        {product.imageNote && <p className="text-xs text-gray-400 mb-3">{product.imageNote}</p>}
        {product.accessoryImg && (
          <figure className="flex items-center gap-2 mb-3 text-xs text-gray-400">
            <img src={product.accessoryImg} alt="Wooden honey dipper detail" loading="lazy" className="w-12 h-12 rounded-lg object-contain" />
            <figcaption>Dipper detail</figcaption>
          </figure>
        )}
        {/* Size Selector */}
        <div className="flex flex-wrap gap-1.5 mb-4">
          {product.sizes.map((size) => (
            <button
              key={size}
              onClick={() => handleSizeSelect(product.id, size)}
              title={`Select ${size} size`}
              aria-pressed={activeSize === size}
              className={`flex-1 basis-[22%] min-h-11 px-2 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all ${
                activeSize === size
                  ? 'bg-white text-black shadow-sm'
                  : 'bg-white/5 text-gray-400 border border-white/10 hover:border-white/20'
              }`}
            >
              {size}
            </button>
          ))}
        </div>

        {/* CTA */}
        <div className="mt-auto space-y-1.5">
          <button
            onClick={() => onAddToCart(selected, activeSize)}
            title={`Add ${product.title} to your harvest bag`}
            className="w-full py-3.5 bg-amber-500 hover:bg-white text-black rounded-xl flex items-center justify-center gap-2 transition-all active:scale-95 group/btn shadow-lg shadow-amber-500/10 font-black text-[9px] uppercase tracking-[0.25em]"
          >
            <span>Add to Bag</span>
            <ShoppingBag size={14} className="group-hover/btn:translate-y-[-1px] transition-transform" />
          </button>
          {product.tag === 'Limited Harvest' && (
            <button
              onClick={() => setWaitlistProduct(product)}
              className="w-full py-2 bg-white/5 hover:bg-white/10 text-amber-400 hover:text-amber-300 border border-amber-500/30 rounded-xl text-[9px] font-bold uppercase tracking-wider transition-colors flex items-center justify-center gap-1.5"
            >
              <Bell size={11} />
              <span>Join Bloom Waitlist</span>
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <section id="collection" className="pt-12 md:pt-16 pb-32 md:pb-24 bg-[#050505] relative overflow-hidden">
      {/* --- BIOLUMINESCENT HONEYCOMB AURORA (Option A+) --- */}
      {/* 1. Glowing Amber Seam & Horizon Halo */}
      <div className="absolute top-0 inset-x-0 h-px bg-gradient-to-r from-transparent via-amber-500/60 to-transparent" />
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-3/4 max-w-3xl h-16 bg-amber-500/15 blur-2xl rounded-full pointer-events-none" />

      {/* 2. Multi-tier Radial Honey Light Field */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[1200px] h-[600px] bg-[radial-gradient(ellipse_75%_50%_at_50%_0%,rgba(245,158,11,0.18)_0%,rgba(217,119,6,0.06)_45%,transparent_75%)] pointer-events-none -z-0" />

      {/* 3. Ambient Honeycomb Texture linking into product cards */}
      <div className="absolute top-0 inset-x-0 h-96 bg-honeycomb opacity-[0.06] pointer-events-none -z-0" />

      {/* 4. Ambient Side Glow */}
      <div className="absolute top-1/4 right-0 w-[500px] h-[500px] bg-amber-500/[0.04] blur-[140px] rounded-full pointer-events-none" />

      <div className="max-w-7xl mx-auto px-6 relative z-10">
        {/* 1. HEADER: The Honey Shop */}
        <div className="mb-10 md:mb-12 space-y-3">
          <SectionHeading
            pre="Golden Grace Honey"
            title="The Honey"
            italic="Shop"
            sub="Limited batches of raw, unpasteurized honey from the Free State veld. Ready to order with direct nationwide courier."
          />
          <p className="text-center text-xs font-mono uppercase tracking-widest text-amber-400/90">
            R75 nationwide delivery below R500 • Free delivery from R500
          </p>
        </div>

        {/* 2. CATEGORY SWITCHER: Luxury Segmented Pill Bar */}
        <div className="flex justify-center mb-12">
          <div className="inline-flex p-1.5 bg-white/5 border border-white/10 rounded-full backdrop-blur-xl gap-1.5 sm:gap-2 flex-wrap sm:flex-nowrap justify-center shadow-2xl">
            {CATEGORIES.map((cat) => {
              const count =
                cat.id === 'all'
                  ? PRODUCTS.length
                  : PRODUCTS.filter((p) => matchesCategory(p, cat.id)).length;
              const isActive = activeCategory === cat.id;

              return (
                <button
                  key={cat.id}
                  onClick={() => setActiveCategory(cat.id)}
                  title={`View ${cat.label}`}
                  className={`flex items-center gap-2 px-5 py-2.5 rounded-full text-[10px] font-black uppercase tracking-[0.2em] transition-all active:scale-95 ${
                    isActive
                      ? 'bg-amber-500 text-black shadow-lg shadow-amber-500/20'
                      : 'text-gray-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  {cat.icon}
                  <span>{cat.label}</span>
                  <span
                    className={`text-[8px] px-1.5 py-0.5 rounded-full font-mono ${
                      isActive ? 'bg-black/20 text-black font-bold' : 'bg-white/10 text-gray-400'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* 3. DYNAMIC REAL ESTATE ADAPTATION */}
        {filteredProducts.length === 1 && !isServiceEnquiry(filteredProducts[0]) ? (
          /* CASE A: Single-item category (e.g. The Squeeze or The Gift) -> Master Showcase + Companion Shelf */
          <div className="space-y-16">
            {/* The Master Showcase Card */}
            {(() => {
              const single = filteredProducts[0];
              const singleActiveSize = selectedSizes[single.id] || single.sizes[0];
              const singleSelected = resolveProductOption(single, singleActiveSize);
              const others = PRODUCTS.filter((p) => p.id !== single.id);

              return (
                <>
                  <div className="max-w-5xl mx-auto bg-white/[0.02] border border-amber-500/20 rounded-[2.5rem] p-6 sm:p-10 md:p-12 shadow-2xl relative overflow-hidden group">
                    <div className="absolute top-0 right-0 w-96 h-96 bg-amber-500/[0.05] blur-[120px] rounded-full pointer-events-none" />
                    
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12 items-center">
                      {/* Image Stage */}
                      <div className="relative aspect-square rounded-[2rem] overflow-hidden bg-[#0a0a0a] border border-white/5 p-8 flex items-center justify-center">
                        {single.tag && (
                          <span className="absolute top-4 left-4 z-20 bg-amber-500 text-black text-[9px] font-black uppercase tracking-widest px-3.5 py-1 rounded-full shadow-xl">
                            {single.tag}
                          </span>
                        )}
                        <OptimizedImage
                          src={single.img}
                          fit="contain"
                          alt={single.title}
                          className="w-full h-full object-contain p-6 group-hover:scale-105 transition-transform duration-1000"
                        />
                      </div>

                      {/* Content & Ordering */}
                      <div className="space-y-5">
                        <div>
                          <div className="flex items-center gap-2 mb-2">
                            <span className="text-amber-500 text-[10px] font-black uppercase tracking-[0.3em]">
                              {single.flora}
                            </span>
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500/40" />
                            <span className="text-gray-400 text-[10px] font-mono uppercase tracking-widest">
                              {singleSelected.batch}
                            </span>
                          </div>
                          <h3 className="text-3xl sm:text-4xl lg:text-5xl font-serif text-white mb-2">
                            {single.title}
                          </h3>
                          <p className="text-2xl sm:text-3xl text-amber-400 font-serif font-medium">
                            <span aria-live="polite">R{singleSelected.price}</span>
                          </p>
                        </div>

                        {single.tasteNotes && (
                          <p className="text-gray-300 text-sm sm:text-base italic leading-relaxed font-light">
                            "{single.tasteNotes}"
                          </p>
                        )}

                        {/* Specs */}
                        <div className="grid grid-cols-2 gap-3 py-3 border-y border-white/5 text-[10px]">
                          <div>
                            <span className="text-gray-500 uppercase tracking-widest block font-bold">Vessel</span>
                            <span className="text-white font-medium">{singleSelected.vessel}</span>
                          </div>
                        </div>

                        {/* Size Selector */}
                        {single.imageNote && <p className="text-xs text-gray-400">{single.imageNote}</p>}
                        <div className="space-y-2">
                          <span className="text-[9px] uppercase tracking-widest text-gray-400 font-bold">
                            Select Vessel Net Weight
                          </span>
                          <div className="flex flex-wrap gap-2">
                            {single.sizes.map((size) => (
                              <button
                                key={size}
                                onClick={() => handleSizeSelect(single.id, size)}
                                aria-pressed={singleActiveSize === size}
                                className={`min-h-11 px-6 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${
                                  singleActiveSize === size
                                    ? 'bg-white text-black shadow-lg'
                                    : 'bg-white/5 text-gray-400 border border-white/10 hover:border-white/20'
                                }`}
                              >
                                {size}
                              </button>
                            ))}
                          </div>
                        </div>

                        {/* Primary Action */}
                        <div className="pt-2 space-y-2">
                          <button
                            onClick={() => onAddToCart(singleSelected, singleActiveSize)}
                            className="w-full py-5 bg-amber-500 hover:bg-white text-black rounded-[1.5rem] flex items-center justify-center gap-3 transition-all font-black text-xs uppercase tracking-[0.3em] shadow-xl shadow-amber-500/10 active:scale-95"
                          >
                            <span>Add to Harvest Bag</span>
                            <ShoppingBag size={18} />
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Companion Shelf: Fills Tablet & Desktop Real Estate with other reserves */}
                  <div className="pt-6 border-t border-white/5">
                    <div className="flex items-center justify-between mb-8">
                      <div>
                        <p className="text-amber-500 text-[9px] font-black uppercase tracking-[0.3em]">
                          Complete Your Flight
                        </p>
                        <h4 className="text-xl sm:text-2xl font-serif text-white">
                          Other Free State Reserves
                        </h4>
                      </div>
                      <button
                        onClick={() => setActiveCategory('all')}
                        className="text-xs text-gray-400 hover:text-amber-400 uppercase tracking-widest font-black transition-colors"
                      >
                        View All ({PRODUCTS.length}) →
                      </button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                      {others.map((product) => renderStandardCard(product))}
                    </div>
                  </div>
                </>
              );
            })()}
          </div>
        ) : filteredProducts.length === 2 ? (
          /* CASE B: Two items (The Jars) -> Balanced 2-Column Desktop Spread */
          <div className="space-y-16">
            <div className="max-w-5xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-8">
              {filteredProducts.map((product) => renderStandardCard(product))}
            </div>

            {/* Companion shelf for remaining items */}
            <div className="pt-6 border-t border-white/5">
              <div className="flex items-center justify-between mb-8">
                <div>
                  <p className="text-amber-500 text-[9px] font-black uppercase tracking-[0.3em]">
                    Additional Formats
                  </p>
                  <h4 className="text-xl sm:text-2xl font-serif text-white">
                    Squeeze & Gift Flights
                  </h4>
                </div>
                <button
                  onClick={() => setActiveCategory('all')}
                  className="text-xs text-gray-400 hover:text-amber-400 uppercase tracking-widest font-black transition-colors"
                >
                  View All ({PRODUCTS.length}) →
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl mx-auto">
                {PRODUCTS.filter((p) => p.category !== 'The Jars').map((product) =>
                  renderStandardCard(product)
                )}
              </div>
            </div>
          </div>
        ) : (
          /* CASE C: All Harvests (4 items) -> Balanced 4-Column Row on Desktop */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
            {filteredProducts.map((product) => renderStandardCard(product))}
          </div>
        )}

        {/* 4. HARVEST COMPARISON TABLE: High-Value Desktop & Tablet Real Estate */}
        <div className="mt-20 hidden md:block border border-white/5 bg-white/[0.015] rounded-[2rem] p-8">
          <div className="flex items-center justify-between mb-6 pb-4 border-b border-white/5">
            <div>
              <p className="text-amber-500 text-[9px] font-black uppercase tracking-[0.4em] mb-1">
                Terroir Intelligence
              </p>
              <h4 className="text-xl font-serif text-white">Harvest Matrix Comparison</h4>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-6 divide-x divide-white/5">
            {PRODUCTS.slice(0, 4).map((p) => (
              <div key={p.id} className="pl-6 first:pl-0 space-y-2">
                <p className="text-white font-serif text-base">{p.title}</p>
                <p className="text-amber-500 text-[9px] font-mono uppercase tracking-wider">{p.flora}</p>
                <p className="text-gray-400 text-xs italic leading-snug">"{p.tasteNotes}"</p>
                <div className="pt-2 text-[9px] text-gray-500 uppercase tracking-widest font-mono flex items-center justify-between">
                  <span>{p.vessel}</span>
                  <span className="text-amber-400/80 font-bold">From R{p.price}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 5. FOOTER ASSURANCE */}
        <div className="mt-16 flex flex-col items-center gap-4 py-8 border-t border-white/5">
          <div className="flex gap-1">
            {[...Array(5)].map((_, i) => (
              <Star key={i} size={10} className="fill-amber-500 text-amber-500" />
            ))}
          </div>
          <p className="text-gray-500 text-[10px] uppercase font-black tracking-[0.5em] text-center">
            Strictly Limited Seasonal Quantities.
            <br className="md:hidden" />
            <span className="text-amber-500/40"> Provided by His Grace.</span>
          </p>
        </div>
      </div>
          <WaitlistModal
        isOpen={Boolean(waitlistProduct)}
        product={waitlistProduct}
        onClose={() => setWaitlistProduct(null)}
      />
    </section>
  );
};

export default Collection;
