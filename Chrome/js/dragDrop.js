const INDICATOR_CLASSES = ['drag-over-left', 'drag-over-right', 'drag-over-center'];

/**
 * Manages HTML5 drag-and-drop interactions for edit mode (reordering and grouping).
 */
export function createDragDropController({
  isEditMode,
  getGroupOrderFromDom,
  getBookmarkOrderFromDom,
  onCreateGroup,
  onAddToGroup,
  onReorderGroups,
  onReorderBookmarks,
}) {
  let dragged = null; // { id, type, el }
  let activeIndicator = null; // { el, cls }
  let dropAction = 'reorder';
  let dropPosition = 'after';

  function clearIndicator() {
    if (!activeIndicator) return;
    activeIndicator.el.classList.remove(...INDICATOR_CLASSES);
    activeIndicator = null;
  }

  function setIndicator(el, cls) {
    if (activeIndicator?.el === el && activeIndicator?.cls === cls) return;
    clearIndicator();
    el.classList.add(cls);
    activeIndicator = { el, cls };
  }

  function handleDragStart(e, id, type) {
    if (!isEditMode()) return;

    const el = e.currentTarget;
    dragged = { id, type, el };

    requestAnimationFrame(() => {
      if (dragged?.el === el) el.classList.add('dragging');
    });

    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', id);

    const dragImage = el.cloneNode(true);
    dragImage.style.position = 'absolute';
    dragImage.style.top = '-1000px';
    dragImage.classList.remove('dragging');
    document.body.appendChild(dragImage);
    e.dataTransfer.setDragImage(dragImage, 30, 30);
    setTimeout(() => dragImage.remove(), 0);
  }

  function handleDragEnd() {
    dragged?.el.classList.remove('dragging');
    clearIndicator();
    dragged = null;
    dropAction = 'reorder';
  }

  function handleDragOver(e) {
    if (!isEditMode() || !dragged) return;

    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';

    const target = e.currentTarget;
    if (target === dragged.el) return;

    const targetType = target.dataset.type;
    const rect = target.getBoundingClientRect();
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    const isNearCenter =
      Math.abs(e.clientX - centerX) < rect.width * 0.25 &&
      Math.abs(e.clientY - centerY) < rect.height * 0.25;

    if (dragged.type === 'bookmark' && targetType === 'bookmark' && isNearCenter) {
      dropAction = 'group';
      dropPosition = 'center';
      setIndicator(target, 'drag-over-center');
    } else if (dragged.type === 'bookmark' && targetType === 'group' && isNearCenter) {
      dropAction = 'addToGroup';
      dropPosition = 'center';
      setIndicator(target, 'drag-over-center');
    } else if (dragged.type === targetType) {
      dropAction = 'reorder';
      dropPosition = e.clientX < centerX ? 'before' : 'after';
      setIndicator(target, dropPosition === 'before' ? 'drag-over-left' : 'drag-over-right');
    } else {
      clearIndicator();
    }
  }

  function handleDragLeave(e) {
    if (!isEditMode()) return;
    if (!e.currentTarget.contains(e.relatedTarget) && activeIndicator?.el === e.currentTarget) {
      clearIndicator();
    }
  }

  function reorderIdList(ids, draggedId, targetId) {
    const fromIndex = ids.indexOf(draggedId);
    if (fromIndex === -1) return null;
    ids.splice(fromIndex, 1);

    const targetIndex = ids.indexOf(targetId);
    if (targetIndex === -1) return null;

    const insertAt = dropPosition === 'after' ? targetIndex + 1 : targetIndex;
    ids.splice(insertAt, 0, draggedId);
    return ids;
  }

  function handleDrop(e) {
    if (!isEditMode() || !dragged) return;
    e.preventDefault();

    const target = e.currentTarget;
    if (target === dragged.el) return;

    const targetId = target.dataset.id;
    const targetType = target.dataset.type;

    if (dropAction === 'group' && dragged.type === 'bookmark' && targetType === 'bookmark') {
      onCreateGroup(targetId, dragged.id);
    } else if (dropAction === 'addToGroup' && dragged.type === 'bookmark' && targetType === 'group') {
      onAddToGroup(targetId, dragged.id);
    } else if (dropAction === 'reorder' && dragged.type === targetType) {
      const order = dragged.type === 'group' ? getGroupOrderFromDom() : getBookmarkOrderFromDom();
      const updatedOrder = reorderIdList(order, dragged.id, targetId);
      if (updatedOrder) {
        if (dragged.type === 'group') {
          onReorderGroups(updatedOrder);
        } else {
          onReorderBookmarks(updatedOrder);
        }
      }
    }

    clearIndicator();
    dropAction = 'reorder';
  }

  function attachHandlers(el, id, type) {
    el.setAttribute('draggable', 'true');
    el.addEventListener('dragstart', (e) => handleDragStart(e, id, type));
    el.addEventListener('dragend', handleDragEnd);
    el.addEventListener('dragover', handleDragOver);
    el.addEventListener('dragleave', handleDragLeave);
    el.addEventListener('drop', handleDrop);
  }

  return { attachHandlers };
}
