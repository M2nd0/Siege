import {
  CATALOG,
  CATALOG_BY_ID,
  COSMETIC_SLOTS,
  LEVEL_REWARDS,
  LEVEL_REWARD_MAX,
  levelFromXp,
  type Cosmetic,
  type CosmeticSlot,
} from '@siege/shared/catalog';
import { useCallback, useEffect, useState } from 'react';
import { refreshProfile, supabase, useAuth } from '../auth/supabase';
import { Btn } from './Btn';

const SLOT_LABEL: Record<CosmeticSlot, string> = {
  skin_knight: 'Knight',
  skin_archer: 'Archer',
  skin_mage: 'Mage',
  skin_thief: 'Thief',
  army_color: 'Army colour',
  banner: 'Banner',
  wall_style: 'Walls',
  victory_att: 'Victory (ATT)',
  victory_def: 'Victory (DEF)',
  title: 'Title',
  emblem: 'Emblem',
};

const RARITY_COLOR: Record<string, string> = {
  default: '#9aa0a6',
  common: '#d8d4c8',
  rare: '#5aa9ff',
  epic: '#c07cff',
  legendary: '#ffb347',
};

interface Challenge {
  challenge_id: string;
  description: string;
  progress: number;
  target: number;
  xp: number;
  completed: boolean;
}

export const hex = (n: number): string => `#${n.toString(16).padStart(6, '0')}`;

/** How an item is earned, for locked tiles. */
export function requirementText(c: Cosmetic): string {
  if (c.unlock.type === 'level') return `Level ${c.unlock.level}`;
  if (c.unlock.type === 'league') return 'League emblem at season end';
  return 'Default';
}

/** Unlocks screen (P11-5): XP track, daily challenges, catalog grid with equip per slot. */
export function UnlocksScreen({ onBack }: { onBack: () => void }) {
  const { session, profile } = useAuth();
  const [owned, setOwned] = useState<Set<string> | null>(null);
  const [equipped, setEquipped] = useState<Record<string, string>>({});
  const [challenges, setChallenges] = useState<Challenge[]>([]);
  const [slot, setSlot] = useState<CosmeticSlot>('skin_knight');
  const [error, setError] = useState('');
  const uid = session?.user.id;

  const load = useCallback(async () => {
    if (!uid) return;
    const [u, e, c] = await Promise.all([
      supabase.from('unlocks').select('cosmetic_id'),
      supabase.from('equipped').select('slot,cosmetic_id').eq('user_id', uid),
      supabase.rpc('my_daily_challenges'),
    ]);
    setOwned(new Set((u.data ?? []).map((r: { cosmetic_id: string }) => r.cosmetic_id)));
    setEquipped(
      Object.fromEntries(
        (e.data ?? []).map((r: { slot: string; cosmetic_id: string }) => [r.slot, r.cosmetic_id]),
      ),
    );
    setChallenges((c.data as Challenge[] | null) ?? []);
    void refreshProfile();
  }, [uid]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  const equip = async (c: Cosmetic): Promise<void> => {
    if (!uid) return;
    setError('');
    const { error: err } = await supabase
      .from('equipped')
      .upsert({ user_id: uid, slot: c.kind, cosmetic_id: c.id }, { onConflict: 'user_id,slot' });
    if (err) setError(err.message);
    else setEquipped((m) => ({ ...m, [c.kind]: c.id }));
  };

  if (!session || !profile) return <div className="ui-muted">Log in to see your unlocks.</div>;
  const lv = levelFromXp(profile.xp);
  const nextRewards = [...Array(4)]
    .map((_, i) => LEVEL_REWARDS.get(lv.level + 1 + i))
    .filter((c): c is Cosmetic => !!c);
  const items = CATALOG.filter((c) => c.kind === slot);

  return (
    <div className="menu-col unlocks" data-testid="unlocks">
      <div className="ui-big">
        Level {lv.level} <span className="ui-muted">({profile.xp} XP)</span>
      </div>
      <div className="profile-xpbar" data-testid="xp-track" title={`${lv.into} / ${lv.need} XP`}>
        <div className="profile-xpfill" style={{ width: `${(100 * lv.into) / lv.need}%` }} />
        <span>
          {lv.into} / {lv.need}
        </span>
      </div>
      <div className="ui-muted" data-testid="next-rewards">
        {lv.level >= LEVEL_REWARD_MAX
          ? 'All level rewards unlocked'
          : `Next: ${nextRewards.map((c) => `Lv ${(c.unlock as { level: number }).level} ${c.name}`).join(' · ')}`}
      </div>

      <div className="unlocks-challenges" data-testid="challenges">
        <div className="ui-muted">Daily challenges</div>
        {challenges.map((c) => (
          <div key={c.challenge_id} className={`unlocks-challenge${c.completed ? ' done' : ''}`}>
            <span>{c.description}</span>
            <span>
              {Math.min(c.progress, c.target)} / {c.target} · {c.xp} XP{c.completed ? ' ✓' : ''}
            </span>
          </div>
        ))}
      </div>

      <div className="ui-row unlocks-slots" data-testid="slot-tabs">
        {COSMETIC_SLOTS.map((s) => (
          <Btn key={s} active={s === slot} onClick={() => setSlot(s)} data-testid={`slot-${s}`}>
            {SLOT_LABEL[s]}
          </Btn>
        ))}
      </div>
      <div className="unlocks-grid" data-testid="catalog-grid">
        {items.map((c) => {
          const has = owned?.has(c.id) ?? false;
          const on = equipped[c.kind] === c.id;
          return (
            <button
              key={c.id}
              type="button"
              className={`unlocks-tile${has ? '' : ' locked'}${on ? ' equipped' : ''}`}
              data-testid={`item-${c.id}`}
              data-state={on ? 'equipped' : has ? 'unlocked' : 'locked'}
              style={{ borderColor: RARITY_COLOR[c.rarity] }}
              disabled={!has || on}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => void equip(c)}
            >
              <span
                className="unlocks-swatch"
                style={{ background: c.color ? hex(c.color) : '#555' }}
              />
              <b>{c.name}</b>
              <small>{on ? 'Equipped' : has ? 'Equip' : requirementText(c)}</small>
            </button>
          );
        })}
      </div>
      {error && <div className="ui-err">{error}</div>}
      <Btn onClick={onBack}>Back</Btn>
    </div>
  );
}

export const cosmeticName = (id: string): string => CATALOG_BY_ID.get(id)?.name ?? id;
