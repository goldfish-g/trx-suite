// A sheet to read: up and down scroll it, as there is little or nothing in it
// to go to.

import { useRef, type ReactNode } from 'react';
import { Sheet } from './Sheet';

interface Props {
    title: string;
    eyebrow?: string;
    onClose(): void;
    children: ReactNode;
}

export function TextSheet({ children, ...sheet }: Props) {
    const content = useRef<HTMLDivElement>(null);
    const scroll = (action: string) => {
        if (action !== 'up' && action !== 'down') return false;
        content.current?.closest('.sheet__body')?.scrollBy({ top: action === 'up' ? -160 : 160, behavior: 'smooth' });
        return true;
    };
    return (
        <Sheet {...sheet} onAction={scroll} wide>
            <div className="sheet__section" ref={content}>{children}</div>
        </Sheet>
    );
}
