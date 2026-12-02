import type { ButtonHTMLAttributes } from 'react';
import { audio } from '../audio/AudioManager';

/** Button that never takes keyboard focus (Space / hotkeys must not re-trigger it). */
export function Btn(props: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  const { active, className, onClick, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      className={`btn${active ? ' active' : ''}${className ? ` ${className}` : ''}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        audio.play('ui_click');
        onClick?.(e);
      }}
    />
  );
}
