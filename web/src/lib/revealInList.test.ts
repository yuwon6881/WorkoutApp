import {afterEach,describe,expect,it,vi} from 'vitest';
import {revealInList, revealInScroller} from './revealInList';

/** Just the box geometry the helper reads; a list 100 px tall starting 500 px down the page. */
function listWithItem(itemTop:number){
  const list={scrollTop:0,clientHeight:100,clientTop:0,getBoundingClientRect:()=>({top:500})};
  const item={offsetHeight:20,getBoundingClientRect:()=>({top:500+itemTop-list.scrollTop})};
  return {list:list as unknown as HTMLElement,item:item as unknown as HTMLElement};
}

describe('revealInList',()=>{
  it('scrolls the list just far enough to show a hidden option',()=>{
    const {list,item}=listWithItem(150);
    revealInList(list,item);
    expect(list.scrollTop).toBe(70);
  });

  it('leaves a visible option alone and centres on request',()=>{
    const {list,item}=listWithItem(40);
    revealInList(list,item);
    expect(list.scrollTop).toBe(0);
    const far=listWithItem(300);
    revealInList(far.list,far.item,'center');
    expect(far.list.scrollTop).toBe(260);
  });
});

describe('revealInScroller', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('scrolls the dialog body and never the clipped dialog frame around it', () => {
    const page = { parentElement: null };
    vi.stubGlobal('document', { body: page, documentElement: page });
    // A clipped frame still scrolls when asked to, which is what scrollIntoView used to do to it.
    const frame = { overflowY: 'hidden', scrollTop: 0, scrollHeight: 900, clientHeight: 600, parentElement: page };
    const body = { overflowY: 'auto', scrollTop: 0, scrollHeight: 2000, clientHeight: 500, clientTop: 0, parentElement: frame,
      getBoundingClientRect: () => ({ top: 100 }) };
    const item = { parentElement: body, offsetHeight: 200, getBoundingClientRect: () => ({ top: 100 + 800 - body.scrollTop }),
      scrollIntoView: vi.fn() };
    vi.stubGlobal('getComputedStyle', (node: { overflowY?: string }) => ({ overflowY: node.overflowY ?? 'visible', scrollPaddingTop: '0px' }));

    revealInScroller(item as unknown as HTMLElement, 'start', 'auto');

    expect(body.scrollTop).toBe(800);
    expect(frame.scrollTop).toBe(0);
    expect(item.scrollIntoView).not.toHaveBeenCalled();
  });

  it('falls back to the page when nothing in between scrolls', () => {
    const page = { parentElement: null };
    vi.stubGlobal('document', { body: page, documentElement: page });
    vi.stubGlobal('getComputedStyle', () => ({ overflowY: 'visible' }));
    const item = { parentElement: { parentElement: page }, scrollIntoView: vi.fn() };
    revealInScroller(item as unknown as HTMLElement, 'center', 'smooth');
    expect(item.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center', inline: 'nearest' });
  });
});
