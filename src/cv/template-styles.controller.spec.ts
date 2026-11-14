import 'reflect-metadata';
import { RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, ROUTE_ARGS_METADATA } from '@nestjs/common/constants';
import { TemplateStylesController } from './template-styles.controller';

/** The route handlers of the controller with the HTTP method each answers. */
const routes = () =>
  Object.getOwnPropertyNames(TemplateStylesController.prototype)
    .filter((name) => name !== 'constructor')
    .map((name) => ({
      name,
      method: Reflect.getMetadata(
        METHOD_METADATA,
        (
          TemplateStylesController.prototype as unknown as Record<
            string,
            object
          >
        )[name],
      ) as RequestMethod,
    }));

describe('TemplateStylesController', () => {
  it('has the two read routes and no write route', () => {
    expect(routes()).toEqual([
      { name: 'getTemplateStyles', method: RequestMethod.GET },
      { name: 'getTemplateStyleById', method: RequestMethod.GET },
    ]);
  });

  it('takes a style id as a key, not a UUID', () => {
    // Style ids are keys such as "ats"; a ParseUUIDPipe would refuse them all
    const args = Reflect.getMetadata(
      ROUTE_ARGS_METADATA,
      TemplateStylesController,
      'getTemplateStyleById',
    ) as Record<string, { data: string; pipes: unknown[] }>;
    const styleId = Object.values(args).find((arg) => arg.data === 'styleId');
    expect(styleId?.pipes).toEqual([]);
  });
});
