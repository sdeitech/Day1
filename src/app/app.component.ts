import { Component } from '@angular/core';
import { ConsultationComponent } from './components/consultation/consultation.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [ConsultationComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css'
})
export class AppComponent {
  title = 'clinical-consultation-agent';
}
