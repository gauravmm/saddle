
import {
  resolveRemoteMarkdownPath,
} from '../src/lib/markdownRemoteLinks';


describe('remote Markdown links', () => {
  it('resolves relative, parent, encoded, and absolute remote paths', () => {
    expect(resolveRemoteMarkdownPath('/home/me/repo/docs/README.md', './images/app.png')).toBe(
      '/home/me/repo/docs/images/app.png',
    );
    expect(resolveRemoteMarkdownPath('/home/me/repo/docs/README.md', '../assets/app.png#preview')).toBe(
      '/home/me/repo/assets/app.png',
    );
    expect(resolveRemoteMarkdownPath('/home/me/repo/README.md', 'assets/app%20screen.png')).toBe(
      '/home/me/repo/assets/app screen.png',
    );
    expect(resolveRemoteMarkdownPath('/home/me/repo/README.md', '/shared/app.png')).toBe(
      '/shared/app.png',
    );
  });

  it.each(['https://example.com/app.png', 'data:image/png;base64,abc', '//cdn.example.com/app.png', '#demo'])(
    'leaves non-SFTP target %s alone',
    target => {
      expect(resolveRemoteMarkdownPath('/home/me/repo/README.md', target)).toBeNull();
    },
  );

});
