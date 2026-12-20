import { fileContents } from '../data/sample-files.js';

export const FileManager = (() => {
  // Tree structure: each node is {type:'file'|'folder', name, path, children:[], content, language}
  let tree = null;
  let nextId = 1;



  function detectLanguage(name){
    const ext = name.split('.').pop().toLowerCase();
    const map = {html:'html', css:'css', js:'javascript', json:'json', md:'markdown', txt:'plaintext'};
    return map[ext] || 'plaintext';
  } 

  function iconClassFor(name, isFolder){
    if(isFolder) return {cls:'fa-solid fa-folder', color:'icon-folder'};
    const ext = name.split('.').pop().toLowerCase();
    if(ext === 'html') return {cls:'fa-brands fa-html5', color:'icon-html'};
    if(ext === 'css') return {cls:'fa-brands fa-css3-alt', color:'icon-css'};
    if(ext === 'js') return {cls:'fa-brands fa-square-js', color:'icon-js'};
    if(ext === 'json') return {cls:'fa-solid fa-code', color:'icon-json'};
    if(ext === 'md') return {cls:'fa-brands fa-markdown', color:'icon-md'};
    return {cls:'fa-regular fa-file', color:'icon-default'};
  }

  function init(){
    tree = {
      id: 'root',
      type:'folder',
      name:'vecozip-demo',
      path:'',
      expanded:true,
      isDemo:true,
      children:[
        makeFile('index.html', fileContents['index.html']),
        makeFile('style.css', fileContents['style.css']),
        makeFile('script.js', fileContents['script.js'])
      ]
    };
  }

  function makeFile(name, content){
    return {
      id:'f'+(nextId++),
      type:'file',
      name,
      path:name,
      content: content !== undefined ? content : '',
      language: detectLanguage(name)
    };
  }

  function makeFolder(name){
    return {
      id:'d'+(nextId++),
      type:'folder',
      name,
      path:name,
      expanded:true,
      children:[]
    };
  }

  function getTree(){ return tree; }

  /* Returns true only when the currently loaded project is a real
     folder on disk (i.e. imported via Import Project), as opposed
     to the built-in in-memory demo tree. */
  function isRealProject(){
    return !!(tree && !tree.isDemo && tree.path);
  }

  function findNode(id, node = tree){
    if(node.id === id) return node;
    if(node.children){
      for(const c of node.children){
        const found = findNode(id, c);
        if(found) return found;
      }
    }
    return null;
  }

  function findByName(name, node = tree){
    if(node.children){
      for(const c of node.children){
        if(c.name === name && c.type === 'file') return c;
        const found = findByName(name, c);
        if(found) return found;
      }
    }
    return null;
  }

  /* Finds the parent folder node of a given child id. Returns null
     if not found or if id belongs to the root. */
  function findParent(id, node = tree){
    if(!node.children) return null;
    for(const c of node.children){
      if(c.id === id) return node;
      const found = findParent(id, c);
      if(found) return found;
    }
    return null;
  }

  function nameExists(name, parent){
    return parent.children.some(c => c.name.toLowerCase() === name.toLowerCase());
  }

  function addFile(name, parentId){
    const parent = parentId ? findNode(parentId) : tree;
    const target = (parent && parent.type === 'folder') ? parent : tree;
    if(nameExists(name, target)) return null;
    const file = makeFile(name, '');
    target.children.push(file);
    return file;
  }

  function addFolder(name, parentId){
    const parent = parentId ? findNode(parentId) : tree;
    const target = (parent && parent.type === 'folder') ? parent : tree;
    if(nameExists(name, target)) return null;
    const folder = makeFolder(name);
    target.children.push(folder);
    return folder;
  }

  function renameNode(id, newName){
    const node = findNode(id);
    if(!node) return false;
    node.name = newName;
    // For the in-memory demo tree, path doubles as the display name.
    // For real projects, path is the actual disk path and is updated
    // separately via updatePathsAfterRename() before this is called.
    if(tree.isDemo) node.path = newName;
    if(node.type === 'file') node.language = detectLanguage(newName);
    return true;
  }

  /* Updates a node's disk path (and, if it's a folder, all descendant
     paths) after a successful on-disk rename. newPath is the new full
     path of the renamed node itself. */
  function updatePathsAfterRename(node, newPath){
    const oldPath = node.path;
    node.path = newPath;
    if(node.type === 'folder' && node.children){
      node.children.forEach(child => {
        const suffix = child.path.slice(oldPath.length);
        updatePathsAfterRename(child, newPath + suffix);
      });
    }
  }

  function deleteNode(id, node = tree){
    if(!node.children) return false;
    const idx = node.children.findIndex(c => c.id === id);
    if(idx !== -1){
      node.children.splice(idx, 1);
      return true;
    }
    for(const c of node.children){
      if(c.children && deleteNode(id, c)) return true;
    }
    return false;
  }

  function updateContent(id, content){
    const node = findNode(id);
    if(node && node.type === 'file'){
      node.content = content;
      return true;
    }
    return false;
  }

  /* Sets a file's baseline "saved" content. Call this right after a
     successful disk read or disk write so isDirty() has something
     correct to compare against. */
  function markSaved(id){
    const node = findNode(id);
    if(node && node.type === 'file'){
      node.savedContent = node.content;
    }
  }

  /* True if a file's in-memory content differs from its last-known
     saved-to-disk content (or it has never been marked saved at all,
     e.g. a brand new file with typed content). */
  function isDirty(id){
    const node = findNode(id);
    if(!node || node.type !== 'file') return false;
    if(node.savedContent === undefined) return false;
    return node.content !== node.savedContent;
  }

  function toggleFolder(id){
    const node = findNode(id);
    if(node && node.type === 'folder'){
      node.expanded = !node.expanded;
      return node.expanded;
    }
    return null;
  }

function loadExternalFiles(files, rootPath, projectName = 'Project'){
  function createNode(item){

    if(item.type === 'file'){
      return {
        id: 'f' + (nextId++),
        type: 'file',
        name: item.name,
        path: item.fullPath,
        content: '',
        language: detectLanguage(item.name)
      };
    }

    return {
      id: 'd' + (nextId++),
      type: 'folder',
      name: item.name,
      path: item.fullPath,
      expanded: true,
      children: (item.children || []).map(createNode)
    };
  }

  tree = {
    id: 'root',
    type: 'folder',
    name: projectName,
    path: rootPath,   // ✅
    expanded: true,
    isDemo:false,
    children: files.map(createNode)
};
}

  /* Re-syncs the tree with a fresh disk scan (array of {name, fullPath,
     type, children} from read-folder), WITHOUT discarding in-memory
     state for files/folders that still exist. Matching is done by
     path, since ids are session-local and meaningless across a rescan.
     - Existing nodes keep their id, content, savedContent, expanded state.
     - New nodes on disk are added.
     - Nodes no longer on disk are removed (unless currently open in a
       tab with unsaved changes — those are kept so work isn't lost). */
  function mergeFromDisk(diskItems, isPathOpenDirty){
    if(!tree) return;

    function mergeLevel(existingChildren, diskChildren){
      const byPath = new Map(existingChildren.map(c => [c.path, c]));
      const merged = [];

      diskChildren.forEach(item => {
        const existing = byPath.get(item.fullPath);

        if(item.type === 'folder'){
          if(existing && existing.type === 'folder'){
            existing.children = mergeLevel(existing.children || [], item.children || []);
            merged.push(existing);
          } else {
            merged.push({
              id: 'd' + (nextId++),
              type: 'folder',
              name: item.name,
              path: item.fullPath,
              expanded: true,
              children: (item.children || []).map(createNodeFresh)
            });
          }
        } else {
          if(existing && existing.type === 'file'){
            merged.push(existing); // keep content/savedContent/id as-is
          } else {
            merged.push({
              id: 'f' + (nextId++),
              type: 'file',
              name: item.name,
              path: item.fullPath,
              content: '',
              language: detectLanguage(item.name)
            });
          }
        }

        byPath.delete(item.fullPath);
      });

      // Anything left in byPath no longer exists on disk.
      // Keep it only if it's open with unsaved changes, to avoid data loss.
      byPath.forEach(orphan => {
        if(orphan.type === 'file' && isPathOpenDirty && isPathOpenDirty(orphan.path)){
          merged.push(orphan);
        }
      });

      return merged;
    }

    function createNodeFresh(item){
      if(item.type === 'file'){
        return {
          id: 'f' + (nextId++),
          type: 'file',
          name: item.name,
          path: item.fullPath,
          content: '',
          language: detectLanguage(item.name)
        };
      }
      return {
        id: 'd' + (nextId++),
        type: 'folder',
        name: item.name,
        path: item.fullPath,
        expanded: true,
        children: (item.children || []).map(createNodeFresh)
      };
    }

    tree.children = mergeLevel(tree.children || [], diskItems);
  }
  return {
    init, getTree, findNode, findByName, findParent, addFile, addFolder,
    renameNode, deleteNode, updateContent, toggleFolder, iconClassFor, detectLanguage,
    loadExternalFiles, isRealProject, updatePathsAfterRename, markSaved, isDirty, mergeFromDisk
  };
})();