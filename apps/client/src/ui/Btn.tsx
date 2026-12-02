import type { ButtonHTMLAttributes } from 'react';
import { audio } from '../audio/AudioManager';
import { Icon, type IconName } from './Icon';

/** Button that never takes keyboard focus (Space / hotkeys must not re-trigger it). */
export function Btn(
  props: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean; icon?: IconName },
) {
  const { active, icon, className, onClick, children, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      className={`ui-btn${active ? ' active' : ''}${className ? ` ${className}` : ''}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        audio.play('ui_click');
        onClick?.(e);
      }}
    >
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}
