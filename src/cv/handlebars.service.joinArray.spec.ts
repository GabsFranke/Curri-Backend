import { Test, TestingModule } from '@nestjs/testing';
import { HandlebarsService } from './handlebars.service';

describe('HandlebarsService - joinArray Helper', () => {
  let service: HandlebarsService;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [HandlebarsService],
    }).compile();

    service = module.get<HandlebarsService>(HandlebarsService);
  });

  describe('joinArray helper', () => {
    it('should join array with separator and create editable elements', () => {
      const template =
        '{{joinArray technologies "span" "tech-item" ", " "technologies"}}';
      const data = { technologies: ['React', 'Node.js', 'TypeScript'] };

      const result = service.compile(template, data);

      expect(result).toContain(
        '<span class="tech-item" data-editable data-path="technologies.0">React</span>',
      );
      expect(result).toContain(
        '<span class="tech-item" data-editable data-path="technologies.1">Node.js</span>',
      );
      expect(result).toContain(
        '<span class="tech-item" data-editable data-path="technologies.2">TypeScript</span>',
      );
      expect(result).toBe(
        '<span class="tech-item" data-editable data-path="technologies.0">React</span>, ' +
          '<span class="tech-item" data-editable data-path="technologies.1">Node.js</span>, ' +
          '<span class="tech-item" data-editable data-path="technologies.2">TypeScript</span>',
      );
    });

    it('should return empty string for empty array', () => {
      const template = '{{joinArray empty "span" "class" ", " "path"}}';
      const data = { empty: [] };

      const result = service.compile(template, data);

      expect(result).toBe('');
    });

    it('should return empty string for non-array input', () => {
      const template = '{{joinArray notArray "span" "class" ", " "path"}}';
      const data = { notArray: 'not an array' };

      const result = service.compile(template, data);

      expect(result).toBe('');
    });

    it('should handle single item array without separator', () => {
      const template = '{{joinArray single "div" "item" " | " "items"}}';
      const data = { single: ['only item'] };

      const result = service.compile(template, data);

      expect(result).toBe(
        '<div class="item" data-editable data-path="items.0">only item</div>',
      );
    });

    it('should handle empty string className', () => {
      const template = '{{joinArray items "span" "" ", " "items"}}';
      const data = { items: ['item1', 'item2'] };

      const result = service.compile(template, data);

      expect(result).toContain(
        '<span data-editable data-path="items.0">item1</span>',
      );
      expect(result).toContain(
        '<span data-editable data-path="items.1">item2</span>',
      );
    });

    it('should escape HTML content in array items', () => {
      const template = '{{joinArray items "span" "item" ", " "items"}}';
      const data = { items: ['<script>alert("xss")</script>', 'normal'] };

      const result = service.compile(template, data);

      // HTML should be escaped to prevent XSS. The render sanitizer writes
      // quotes in text as-is, only < > & stay escaped.
      expect(result).toContain('&lt;script&gt;alert("xss")&lt;/script&gt;');
      expect(result).not.toContain('<script>alert("xss")</script>');
    });

    it('should handle null and undefined items', () => {
      const template = '{{joinArray items "span" "item" ", " "items"}}';
      const data = { items: ['item1', null, undefined, 'item2'] };

      const result = service.compile(template, data);

      expect(result).toContain(
        '<span class="item" data-editable data-path="items.0">item1</span>',
      );
      expect(result).toContain(
        '<span class="item" data-editable data-path="items.1"></span>',
      );
      expect(result).toContain(
        '<span class="item" data-editable data-path="items.2"></span>',
      );
      expect(result).toContain(
        '<span class="item" data-editable data-path="items.3">item2</span>',
      );
    });

    it('should throw error for invalid tagName', () => {
      const template = '{{joinArray items "" "class" ", " "path"}}';
      const data = { items: ['item1'] };

      expect(() => service.compile(template, data)).toThrow(
        'joinArray: tagName must be a non-empty string',
      );
    });

    it('should throw error for invalid classNames', () => {
      const template = '{{joinArray items "span" null ", " "path"}}';
      const data = { items: ['item1'] };

      expect(() => service.compile(template, data)).toThrow(
        'joinArray: classNames must be a string',
      );
    });

    it('should throw error for invalid separator', () => {
      const template = '{{joinArray items "span" "class" null "path"}}';
      const data = { items: ['item1'] };

      expect(() => service.compile(template, data)).toThrow(
        'joinArray: separator must be a string',
      );
    });

    it('should throw error for invalid basePath', () => {
      const template = '{{joinArray items "span" "class" ", " null}}';
      const data = { items: ['item1'] };

      expect(() => service.compile(template, data)).toThrow(
        'joinArray: basePath must be a string',
      );
    });

    it('should handle different HTML tags', () => {
      const template = '{{joinArray items "li" "list-item" "" "list"}}';
      const data = { items: ['item1', 'item2'] };

      const result = service.compile(template, data);

      expect(result).toContain(
        '<li class="list-item" data-editable data-path="list.0">item1</li>',
      );
      expect(result).toContain(
        '<li class="list-item" data-editable data-path="list.1">item2</li>',
      );
    });

    it('should handle different separators correctly', () => {
      const template = '{{joinArray items "span" "item" " | " "items"}}';
      const data = { items: ['item1', 'item2', 'item3'] };

      const result = service.compile(template, data);

      expect(result).toContain(
        '<span class="item" data-editable data-path="items.0">item1</span> | ',
      );
      expect(result).toContain(
        '<span class="item" data-editable data-path="items.1">item2</span> | ',
      );
      expect(result).toContain(
        '<span class="item" data-editable data-path="items.2">item3</span>',
      );
      // Should not have separator after last item
      expect(result).not.toMatch(/item3<\/span> \| $/);
    });
  });
});
