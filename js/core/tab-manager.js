export const TabManager = (() => {
  let openTabs = []; // array of file node ids, in order
  let activeTabId = null;

  function getTabs(){ return openTabs; }
  function getActiveId(){ return activeTabId; }

  function openTab(fileId){
    if(!openTabs.includes(fileId)){
      openTabs.push(fileId);
    }
    activeTabId = fileId;
  }

  function closeTab(fileId){
    const idx = openTabs.indexOf(fileId);
    if(idx === -1) return;
    openTabs.splice(idx, 1);

    if(activeTabId === fileId){
      if(openTabs.length === 0){
        activeTabId = null;
      } else if(idx > 0){
        activeTabId = openTabs[idx - 1];
      } else {
        activeTabId = openTabs[0];
      }
    }
  }

  function setActive(fileId){
    if(openTabs.includes(fileId)) activeTabId = fileId;
  }

  function isOpen(fileId){
    return openTabs.includes(fileId);
  }

  function closeAll(){
    openTabs = [];
    activeTabId = null;
  }

  function removeIfOpen(fileId){
    closeTab(fileId);
  }

  return { getTabs, getActiveId, openTab, closeTab, setActive, isOpen, closeAll, removeIfOpen };
})();