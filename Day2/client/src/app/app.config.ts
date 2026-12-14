import { ApplicationConfig, provideZoneChangeDetection } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { provideAnimationsAsync } from '@angular/platform-browser/animations/async';
import { provideToastr } from 'ngx-toastr';
import { provideStore } from '@ngrx/store';

import { routes } from './app.routes';
import { intakeReducer } from './state-store/intake.reducer';
import { apiErrorInterceptor } from './common/interceptors/api-error.interceptor';

export const appConfig: ApplicationConfig = {
  providers: [
    provideZoneChangeDetection({ eventCoalescing: true }),
    provideRouter(routes),
    provideHttpClient(withInterceptors([apiErrorInterceptor])),
    provideAnimationsAsync(),
    provideToastr({ positionClass: 'toast-bottom-right', timeOut: 3500, preventDuplicates: true }),
    provideStore({ intake: intakeReducer }),
  ],
};
