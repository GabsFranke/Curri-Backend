import axios from 'axios';
import { JSearchProvider } from './jsearch.provider';
import { SearchQuery } from '../../types/job.types';

// Mock axios
jest.mock('axios', () => ({
  ...jest.requireActual('axios'),
  create: jest.fn(() => ({
    get: jest.fn(),
  })),
  isAxiosError: jest.fn(),
}));

// Mock logger to capture warn calls
const mockWarn = jest.fn();
jest.mock('../../../logger/logger.service', () => ({
  LoggerService: jest.fn().mockImplementation(() => ({
    warn: mockWarn,
    log: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    verbose: jest.fn(),
  })),
}));

/** Sample JSearch API response matching the RapidAPI structure */
const mockJSearchSuccessResponse = {
  status: 'OK',
  data: [
    {
      job_id: 'abc123',
      job_title: 'Senior Frontend Developer ',
      employer_name: ' TechCorp Inc. ',
      job_description:
        'We are looking for an experienced frontend developer with expertise in React, TypeScript, and modern web development practices. You will be building high-quality user interfaces...',
      job_apply_link: 'https://example.com/jobs/abc123',
      job_city: 'San Francisco',
      job_state: 'CA',
      job_country: 'US',
      job_is_remote: false,
      job_posted_at_datetime_utc: '2026-06-01T12:00:00.000Z',
      job_min_salary: 120000,
      job_max_salary: 180000,
      job_salary_currency: 'USD',
      job_employment_type: 'FULLTIME',
    },
    {
      job_id: 'def456',
      job_title: 'Remote Backend Engineer',
      employer_name: 'CloudSoft',
      job_description: 'Build scalable backend services with Node.js and PostgreSQL.',
      job_apply_link: 'https://example.com/jobs/def456',
      job_city: null,
      job_state: null,
      job_country: 'US',
      job_is_remote: true,
      job_posted_at_datetime_utc: '2026-06-03T08:30:00.000Z',
      job_min_salary: null,
      job_max_salary: null,
      job_salary_currency: null,
      job_employment_type: 'FULLTIME',
    },
    {
      job_id: '',
      job_title: '',
      employer_name: '',
      job_description: '',
      job_apply_link: '',
      job_city: null,
      job_state: null,
      job_country: null,
      job_is_remote: false,
      job_posted_at_datetime_utc: null,
      job_min_salary: null,
      job_max_salary: null,
      job_salary_currency: null,
      job_employment_type: 'FULLTIME',
    },
  ],
};

const baseSearchQuery: SearchQuery = {
  query: 'frontend developer',
  filters: {
    location: 'San Francisco, CA',
    remote: false,
    datePosted: 'week',
  },
};

describe('JSearchProvider', () => {
  let provider: JSearchProvider;
  let mockGet: jest.Mock;
  let originalEnv: NodeJS.ProcessEnv;

  beforeEach(() => {
    originalEnv = { ...process.env };
    process.env.JSEARCH_API_KEY = 'test-api-key';
    process.env.JSEARCH_API_HOST = 'jsearch.p.rapidapi.com';

    mockWarn.mockClear();

    // Create fresh mock for each test
    mockGet = jest.fn();
    (axios.create as jest.Mock).mockReturnValue({ get: mockGet });
    (axios.isAxiosError as unknown as jest.Mock).mockReturnValue(false);

    provider = new JSearchProvider();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.clearAllMocks();
  });

  // ─── Constructor & Configuration ──────────────────────────────

  describe('constructor', () => {
    it('should use environment variables for API key and host', () => {
      process.env.JSEARCH_API_KEY = 'my-custom-key';
      process.env.JSEARCH_API_HOST = 'custom.jsearch.host';

      const customProvider = new JSearchProvider();

      expect(axios.create).toHaveBeenCalledWith(
        expect.objectContaining({
          baseURL: 'https://custom.jsearch.host',
          headers: expect.objectContaining({
            'X-RapidAPI-Key': 'my-custom-key',
            'X-RapidAPI-Host': 'custom.jsearch.host',
          }),
        }),
      );
    });

    it('should default API host when JSEARCH_API_HOST is not set', () => {
      delete process.env.JSEARCH_API_HOST;
      process.env.JSEARCH_API_KEY = 'test-key';

      new JSearchProvider();

      expect(axios.create).toHaveBeenCalledWith(
        expect.objectContaining({
          baseURL: 'https://jsearch.p.rapidapi.com',
        }),
      );
    });
  });

  // ─── Successful Search ────────────────────────────────────────

  describe('search', () => {
    it('should return normalized JobListing[] on successful API response', async () => {
      mockGet.mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      const results = await provider.search(baseSearchQuery);

      expect(results).toHaveLength(3);

      // First job — fully populated
      expect(results[0]).toEqual({
        id: 'abc123',
        title: 'Senior Frontend Developer',
        company: 'TechCorp Inc.',
        description: expect.stringContaining(
          'We are looking for an experienced frontend developer',
        ),
        url: 'https://example.com/jobs/abc123',
        location: 'San Francisco, CA, US',
        salaryMin: 120000,
        salaryMax: 180000,
        salaryCurrency: 'USD',
        postedDate: new Date('2026-06-01T12:00:00.000Z'),
        source: 'jsearch',
      });

      // Second job — remote with no salary
      expect(results[1]).toEqual({
        id: 'def456',
        title: 'Remote Backend Engineer',
        company: 'CloudSoft',
        description: 'Build scalable backend services with Node.js and PostgreSQL.',
        url: 'https://example.com/jobs/def456',
        location: 'Remote',
        salaryMin: undefined,
        salaryMax: undefined,
        salaryCurrency: undefined,
        postedDate: new Date('2026-06-03T08:30:00.000Z'),
        source: 'jsearch',
      });

      // Third job — all empty fields get defaults
      expect(results[2]).toMatchObject({
        title: 'Untitled Position',
        company: 'Unknown Company',
        description: 'No description available.',
        url: '',
        location: 'Location not specified',
        source: 'jsearch',
      });
    });

    it('should generate a fallback ID when job_id is empty', async () => {
      mockGet.mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      const results = await provider.search(baseSearchQuery);

      expect(results[2].id).toMatch(/^jsearch-\d+-[a-z0-9]+$/);
    });

    it('should pass query and filter params to the API', async () => {
      mockGet.mockResolvedValueOnce({ data: { ...mockJSearchSuccessResponse, data: [] } });

      await provider.search({
        query: 'backend developer',
        filters: {
          location: 'New York',
          remote: true,
          datePosted: 'month',
          employmentType: ['FULLTIME', 'CONTRACTOR'],
        },
      });

      expect(mockGet).toHaveBeenCalledWith('/search', {
        params: expect.objectContaining({
          query: 'backend developer',
          location: 'New York',
          remote_jobs_only: true,
          date_posted: 'month',
          employment_types: 'FULLTIME,CONTRACTOR',
        }),
      });
    });

    it('should not pass date_posted when filter is "any"', async () => {
      mockGet.mockResolvedValueOnce({ data: { ...mockJSearchSuccessResponse, data: [] } });

      await provider.search({
        query: 'test',
        filters: { datePosted: 'any' },
      });

      expect(mockGet).toHaveBeenCalledWith('/search', {
        params: expect.not.objectContaining({
          date_posted: expect.anything(),
        }),
      });
    });
  });

  // ─── Error Handling ───────────────────────────────────────────

  describe('error handling', () => {
    it('should return empty array when API key is missing', async () => {
      delete process.env.JSEARCH_API_KEY;
      const noKeyProvider = new JSearchProvider();

      const results = await noKeyProvider.search(baseSearchQuery);

      expect(results).toEqual([]);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('JSEARCH_API_KEY'),
      );
    });

    it('should return empty array on network error (not axios)', async () => {
      const networkError = new Error('Connection refused');
      mockGet
        .mockRejectedValueOnce(networkError)
        .mockRejectedValueOnce(networkError)
        .mockRejectedValueOnce(networkError);

      const results = await provider.search(baseSearchQuery);

      expect(results).toEqual([]);
      // Last warning should contain the error message (after 2 retry warnings)
      expect(mockWarn).toHaveBeenLastCalledWith(
        expect.stringContaining('Connection refused'),
      );
    });

    it('should return empty array on 500 server error', async () => {
      const axiosError = new Error('Internal Server Error') as Error & {
        isAxiosError: boolean;
        response: { status: number };
      };
      axiosError.isAxiosError = true;
      axiosError.response = { status: 500 };
      axiosError.message = 'Internal Server Error';

      (axios.isAxiosError as unknown as jest.Mock).mockReturnValue(true);
      mockGet
        .mockRejectedValueOnce(axiosError)
        .mockRejectedValueOnce(axiosError)
        .mockRejectedValueOnce(axiosError);

      const results = await provider.search(baseSearchQuery);

      expect(results).toEqual([]);
      // Last warn call should contain the HTTP status
      expect(mockWarn).toHaveBeenLastCalledWith(
        expect.stringContaining('HTTP 500'),
      );
    });

    it('should detect 429 rate limit and log warning', async () => {
      const rateLimitError = new Error('Too Many Requests') as Error & {
        isAxiosError: boolean;
        response: { status: number };
      };
      rateLimitError.isAxiosError = true;
      rateLimitError.response = { status: 429 };

      (axios.isAxiosError as unknown as jest.Mock).mockReturnValue(true);
      mockGet
        .mockRejectedValueOnce(rateLimitError)
        .mockRejectedValueOnce(rateLimitError)
        .mockRejectedValueOnce(rateLimitError);

      const results = await provider.search(baseSearchQuery);

      expect(results).toEqual([]);
      // Last warn call should mention rate limit
      expect(mockWarn).toHaveBeenLastCalledWith(
        expect.stringContaining('rate limit'),
      );
    });

    it('should return empty array on empty/invalid API response', async () => {
      mockGet.mockResolvedValueOnce({ data: { status: 'ERROR', data: null } });

      const results = await provider.search(baseSearchQuery);

      expect(results).toEqual([]);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('unexpected response structure'),
      );
    });

    it('should return empty array when response data is not an array', async () => {
      mockGet.mockResolvedValueOnce({
        data: { status: 'OK', data: 'not-an-array' },
      });

      const results = await provider.search(baseSearchQuery);

      expect(results).toEqual([]);
    });
  });

  // ─── Retry Logic ──────────────────────────────────────────────

  describe('retry logic', () => {
    it('should retry on failure and succeed on second attempt', async () => {
      mockGet
        .mockRejectedValueOnce(new Error('Temporary failure'))
        .mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      const results = await provider.search(baseSearchQuery);

      expect(mockGet).toHaveBeenCalledTimes(2);
      expect(results).toHaveLength(3);
      expect(mockWarn).toHaveBeenCalledWith(
        expect.stringContaining('retrying'),
      );
    });

    it('should retry up to MAX_RETRIES (2) and then return []', async () => {
      mockGet
        .mockRejectedValueOnce(new Error('Failure 1'))
        .mockRejectedValueOnce(new Error('Failure 2'))
        .mockRejectedValueOnce(new Error('Failure 3'));

      const results = await provider.search(baseSearchQuery);

      expect(mockGet).toHaveBeenCalledTimes(3); // initial + 2 retries
      expect(results).toEqual([]);
      expect(mockWarn).toHaveBeenCalledTimes(3); // 2 retry warnings + 1 error
    });

    it('should use exponential backoff for retries', async () => {
      jest.useFakeTimers();

      mockGet
        .mockRejectedValueOnce(new Error('Fail 1'))
        .mockRejectedValueOnce(new Error('Fail 2'))
        .mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      const searchPromise = provider.search(baseSearchQuery);

      // First retry delay should be ~1000ms
      await jest.advanceTimersByTimeAsync(1000);
      // Second retry delay should be ~2000ms
      await jest.advanceTimersByTimeAsync(2000);

      const results = await searchPromise;

      expect(mockGet).toHaveBeenCalledTimes(3);
      expect(results).toHaveLength(3);

      jest.useRealTimers();
    });
  });

  // ─── Field Normalization ──────────────────────────────────────

  describe('field normalization', () => {
    it('should trim whitespace from title and company', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          status: 'OK',
          data: [
            {
              ...mockJSearchSuccessResponse.data[0],
              job_title: '  Full Stack Developer  ',
              employer_name: '  BigCo  ',
            },
          ],
        },
      });

      const results = await provider.search(baseSearchQuery);

      expect(results[0].title).toBe('Full Stack Developer');
      expect(results[0].company).toBe('BigCo');
    });

    it('should build location with city and state for non-remote jobs', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          status: 'OK',
          data: [
            {
              ...mockJSearchSuccessResponse.data[0],
              job_is_remote: false,
              job_city: 'Austin',
              job_state: 'TX',
              job_country: 'US',
            },
          ],
        },
      });

      const results = await provider.search(baseSearchQuery);

      expect(results[0].location).toBe('Austin, TX, US');
    });

    it('should build location as "Remote" for remote jobs even with city', async () => {
      mockGet.mockResolvedValueOnce({
        data: {
          status: 'OK',
          data: [
            {
              ...mockJSearchSuccessResponse.data[1],
              job_is_remote: true,
              job_city: 'Chicago',
              job_state: 'IL',
            },
          ],
        },
      });

      const results = await provider.search(baseSearchQuery);

      expect(results[0].location).toBe('Remote, Chicago, IL');
    });

    it('should truncate long descriptions', async () => {
      const longDescription = 'A'.repeat(800);
      mockGet.mockResolvedValueOnce({
        data: {
          status: 'OK',
          data: [{ ...mockJSearchSuccessResponse.data[0], job_description: longDescription }],
        },
      });

      const results = await provider.search(baseSearchQuery);

      expect(results[0].description.length).toBeLessThanOrEqual(501); // 500 + '…'
      expect(results[0].description).toMatch(/…$/);
    });

    it('should handle null posted date by using current date', async () => {
      const before = new Date();
      mockGet.mockResolvedValueOnce({
        data: {
          status: 'OK',
          data: [
            {
              ...mockJSearchSuccessResponse.data[0],
              job_posted_at_datetime_utc: null,
            },
          ],
        },
      });

      const results = await provider.search(baseSearchQuery);
      const after = new Date();

      expect(results[0].postedDate.getTime()).toBeGreaterThanOrEqual(
        before.getTime() - 1000,
      );
      expect(results[0].postedDate.getTime()).toBeLessThanOrEqual(
        after.getTime() + 1000,
      );
    });

    it('should set source to "jsearch" for all results', async () => {
      mockGet.mockResolvedValueOnce({ data: mockJSearchSuccessResponse });

      const results = await provider.search(baseSearchQuery);

      results.forEach((result) => {
        expect(result.source).toBe('jsearch');
      });
    });
  });

  // ─── Edge Cases ───────────────────────────────────────────────

  describe('edge cases', () => {
    it('should handle empty results array', async () => {
      mockGet.mockResolvedValueOnce({
        data: { status: 'OK', data: [] },
      });

      const results = await provider.search(baseSearchQuery);

      expect(results).toEqual([]);
    });

    it('should handle query without filters', async () => {
      mockGet.mockResolvedValueOnce({
        data: { status: 'OK', data: [] },
      });

      await provider.search({ query: 'developer' });

      expect(mockGet).toHaveBeenCalledWith('/search', {
        params: expect.objectContaining({
          query: 'developer',
        }),
      });
    });
  });
});
