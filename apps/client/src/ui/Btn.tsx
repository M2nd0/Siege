import type { ButtonHTMLAttributes } from 'react';

/** Button that never takes keyboard focus (Space / hotkeys must not re-trigger it). */
export function Btn(props: ButtonHTMLAttributes<HTMLButtonElement> & { active?: boolean }) {
  const { active, className, ...rest } = props;
  return (
    <button
      type="button"
      {...rest}
      className={`btn${active ? ' active' : ''}${className ? ` ${className}` : ''}`}
      onMouseDown={(e) => e.preventDefault()}
    />
  );
}
