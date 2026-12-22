/** Drop a .susp or .sa file anywhere on the window to open it. Dock tabs are dragged too, so only file drags are taken. */
import { useEffect, useState } from 'react';
import { droppedFile } from '../app/platform';
import { useWorkbench } from '../app/workbench';

const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');

export function DropFile() {
  const { openFile } = useWorkbench();
  const [over, setOver] = useState(false);
  useEffect(() => {
    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
      setOver(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setOver(false); // left the window, not just one element for another
    };
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      setOver(false);
      void droppedFile(e.dataTransfer!).then((f) => f && openFile(f));
    };
    window.addEventListener('dragover', onOver);
    window.addEventListener('dragleave', onLeave);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onOver);
      window.removeEventListener('dragleave', onLeave);
      window.removeEventListener('drop', onDrop);
    };
  }, [openFile]);
  return over ? <div className="drop-over">Drop a .susp or .sa file to open it</div> : null;
}
