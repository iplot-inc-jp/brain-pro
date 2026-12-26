// テスト用。選ぶ欄（PickField）を開いて選ぶ。

import { fireEvent, screen, within } from '@testing-library/react';

/** 選ぶ欄のボタン。読み上げの名前は「会議：選んでいるもの」。 */
export const pickField = (label: string, root: HTMLElement = document.body) =>
  within(root).getByRole('button', { name: (name) => name.startsWith(`${label}：`) });

/** 欄を押してモーダルを開く。 */
export function openPicker(label: string, root?: HTMLElement) {
  fireEvent.click(pickField(label, root));
  return within(screen.getByRole('dialog', { name: `${label}を選ぶ` }));
}

/** 欄を開いて、1つ選ぶ。 */
export async function pick(label: string, option: string | RegExp, root?: HTMLElement) {
  fireEvent.click(await openPicker(label, root).findByRole('option', { name: option }));
}
